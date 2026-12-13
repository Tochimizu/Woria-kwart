"""Serveur HTTP et simulation multijoueur de Woria Kwart."""
import asyncio
import json
import math
import os
import re
import time
import uuid
from pathlib import Path

from aiohttp import WSMsgType, web

DT = 1 / 60
ROLES = ("speed", "steering", "shooter")
WEB = Path(__file__).resolve().parent.parent / "web"
ROOMS = web.AppKey('rooms', dict)


def car(team):
    return dict(x=44.0 if team == 0 else 49.0, y=0.0, heading=math.pi / 2,
                speed=0.0, hp=3, lap=0, checkpoint=0, boost_remaining=0.0,
                boost_cooldown=0.0, penalty_remaining=0.0, aim=0.0,
                controls={}, previous_angle=0.0, shot_cooldown=0.0, hits=0)


class Room:
    def __init__(self):
        self.players = []
        self.cars = [car(0), car(1)]
        self.bullets = []
        self.phase = "lobby"
        self.countdown = 0.0
        self.started = False
        self.next_bullet = 0
        self.offers = {}

    def reset(self):
        self.players = [p for p in self.players if p['connected']]
        for p in self.players:
            p['ready'] = False
        self.cars = [car(0), car(1)]
        self.bullets = []
        self.phase, self.countdown, self.started = 'lobby', 0.0, False
        self.offers.clear()

    def snapshot(self, code):
        winners = [i for i, c in enumerate(self.cars) if c['lap'] >= 3]
        return dict(event="state", room=code, phase=self.phase, countdown=self.countdown,
                    players=[{k: v for k, v in p.items() if k not in ('token', 'ws', 'disconnected_for', 'last_input')} for p in self.players],
                    cars=[{k: v for k, v in c.items() if k not in ('controls', 'previous_angle')} for c in self.cars],
                    bullets=self.bullets, winner=winners[0] if len(winners) == 1 else None,
                    track=dict(inner_radius=35.0, outer_radius=60.0, laps=3))

    def neutralize(self, player):
        controls = self.cars[player['team']]['controls']
        for key in (("accelerate", "brake", "boost"), ("left", "right"), ("aim_left", "aim_right", "shoot", "aim_center"))[player['role']]:
            controls[key] = False

    def tick(self):
        if self.phase == 'paused':
            for p in self.players:
                if not p['connected']:
                    p['disconnected_for'] += DT
                    if p['disconnected_for'] >= 30:
                        self.phase = 'cancelled'
            return
        if self.phase == 'countdown':
            self.countdown = max(0.0, self.countdown - DT)
            if self.countdown == 0:
                self.started = True
                self.phase = 'racing'
            return
        if self.phase != 'racing':
            return
        for p in self.players:
            if time.monotonic() - p['last_input'] > 1:
                self.neutralize(p)
        for team, c in enumerate(self.cars):
            ctl = c['controls']
            if c['penalty_remaining'] > 0:
                c['penalty_remaining'] = max(0.0, c['penalty_remaining'] - DT)
                if c['penalty_remaining'] == 0:
                    c['hp'] = 3
            c['boost_cooldown'] = max(0.0, c['boost_cooldown'] - DT)
            c['shot_cooldown'] = max(0.0, c['shot_cooldown'] - DT)
            if ctl.get('brake') and c['boost_remaining'] > 0:
                c['boost_remaining'], c['boost_cooldown'] = 0.0, 8.0
            if ctl.get('boost') and not ctl.get('brake') and c['boost_remaining'] <= 0 and c['boost_cooldown'] <= 0:
                c['boost_remaining'] = 2.0
            ctl['boost'] = False
            if c['boost_remaining'] > 0:
                c['boost_remaining'] = max(0.0, c['boost_remaining'] - DT)
                if c['boost_remaining'] == 0:
                    c['boost_cooldown'] = 8.0
            maximum = 18 * (1.25 if c['boost_remaining'] > 0 else 1) * (0.5 if c['penalty_remaining'] > 0 else 1)
            acceleration = -18 if ctl.get('brake') else 9 if ctl.get('accelerate') else -3
            if c['boost_remaining'] > 0 and not ctl.get('brake'):
                acceleration += 6
            c['speed'] = max(0.0, min(maximum, c['speed'] + acceleration * DT))
            c['heading'] -= (bool(ctl.get('right')) - bool(ctl.get('left'))) * 2 * DT * min(c['speed'] / 8, 1)
            c['aim'] += (bool(ctl.get('aim_left')) - bool(ctl.get('aim_right'))) * 2.5 * DT
            if ctl.get('aim_center'):
                c['aim'] = 0.0
            c['x'] += math.cos(c['heading']) * c['speed'] * DT
            c['y'] += math.sin(c['heading']) * c['speed'] * DT
            radius = math.hypot(c['x'], c['y'])
            clamped = max(35, min(60, radius))
            if radius != clamped and radius > 0:
                c['x'] *= clamped / radius
                c['y'] *= clamped / radius
                c['speed'] *= 0.95
            angle = math.atan2(c['y'], c['x']) % (2 * math.pi)
            previous = c['previous_angle']
            target = (c['checkpoint'] + 1) * math.pi / 2
            crossed = previous > 3 * math.pi / 2 and angle < math.pi / 2 if c['checkpoint'] == 3 else previous < target <= angle and angle - previous < math.pi
            if crossed:
                if c['checkpoint'] == 3:
                    c['lap'] += 1
                    c['checkpoint'] = 0
                else:
                    c['checkpoint'] += 1
            c['previous_angle'] = angle
            if ctl.get('shoot') and c['shot_cooldown'] <= 0:
                c['shot_cooldown'] = 1.0
                direction = c['heading'] + c['aim']
                self.next_bullet += 1
                self.bullets.append(dict(id=self.next_bullet, team=team, x=c['x'] + math.cos(direction) * 2,
                                         y=c['y'] + math.sin(direction) * 2, vx=math.cos(direction) * 35,
                                         vy=math.sin(direction) * 35, ttl=3.0))
        for bullet in self.bullets:
            bullet['x'] += bullet['vx'] * DT
            bullet['y'] += bullet['vy'] * DT
            bullet['ttl'] -= DT
            target = self.cars[1 - bullet['team']]
            if math.hypot(bullet['x'] - target['x'], bullet['y'] - target['y']) < 2:
                bullet['ttl'] = 0
                if target['penalty_remaining'] <= 0:
                    target['hp'] -= 1
                    self.cars[bullet['team']]['hits'] += 1
                    if target['hp'] == 0:
                        target['penalty_remaining'] = 2.0
                        if target['boost_remaining'] > 0:
                            target['boost_remaining'], target['boost_cooldown'] = 0.0, 8.0
            if not 35 <= math.hypot(bullet['x'], bullet['y']) <= 60:
                bullet['ttl'] = 0
        self.bullets = [b for b in self.bullets if b['ttl'] > 0]
        if any(c['lap'] >= 3 for c in self.cars):
            self.phase = 'finished'


async def socket(request):
    ws = web.WebSocketResponse(max_msg_size=4096, heartbeat=30)
    await ws.prepare(request)
    rooms = request.app[ROOMS]
    player = room = None
    code = None
    try:
        first = await ws.receive()
        try:
            data = json.loads(first.data) if first.type == WSMsgType.TEXT else None
        except (ValueError, TypeError):
            data = None
        if not isinstance(data, dict) or data.get('type') != 'join':
            await ws.send_json(dict(event='error', message='First message must be join'))
            return ws
        code, name = data.get('room'), data.get('name')
        if not isinstance(code, str) or not re.fullmatch(r'[A-Za-z0-9-]{1,32}', code) or not isinstance(name, str) or not name.strip() or len(name) > 24:
            await ws.send_json(dict(event='error', message='Invalid room or name'))
            return ws
        room = rooms.setdefault(code, Room())
        token = data.get('token')
        player = next((p for p in room.players if isinstance(token, str) and p['token'] == token and not p['connected']), None)
        if player:
            player.update(connected=True, disconnected_for=0.0, ws=ws, last_input=time.monotonic())
            if room.phase == 'paused' and all(p['connected'] for p in room.players):
                for c in room.cars:
                    c['controls'] = {}
                    c['shot_cooldown'] = 0.0
                room.phase, room.countdown = 'countdown', 3.0
        elif room.phase == 'lobby' and len(room.players) < 6:
            slot = next(i for i in range(6) if not any(p['team'] == i % 2 and p['role'] == i // 2 for p in room.players))
            player = dict(id=str(uuid.uuid4()), token=str(uuid.uuid4()), name=name.strip(), team=slot % 2, role=slot // 2,
                          ready=False, connected=True, disconnected_for=0.0, last_input=time.monotonic(), ws=ws)
            room.players.append(player)
        else:
            await ws.send_json(dict(event='error', message='Room full or game already started'))
            return ws
        await ws.send_json(dict(event='joined', room=code, id=player['id'], token=player['token'], team=player['team'], role=ROLES[player['role']]))
        async for message in ws:
            if message.type != WSMsgType.TEXT:
                continue
            try:
                command = json.loads(message.data)
            except ValueError:
                continue
            if not isinstance(command, dict):
                continue
            if command.get('type') == 'slot' and room.phase == 'lobby':
                team, role = command.get('team'), command.get('role')
                if type(team) is not int or team not in (0, 1) or type(role) is not int or role not in range(3):
                    continue
                target = next((p for p in room.players if p['team'] == team and p['role'] == role), None)
                if target is None:
                    player.update(team=team, role=role, ready=False)
                    room.offers.clear()
                elif target is not player:
                    room.offers[target['id']] = player['id']
                    await target['ws'].send_json(dict(event='offer', id=player['id'], name=player['name']))
                    await ws.send_json(dict(event='notice', message='Proposition envoyée.'))
            elif command.get('type') == 'offer_reply' and room.phase == 'lobby':
                proposer_id = room.offers.pop(player['id'], None)
                proposer = next((p for p in room.players if p['id'] == proposer_id), None)
                if proposer and proposer_id == command.get('id'):
                    if command.get('accept') is True:
                        player['team'], proposer['team'] = proposer['team'], player['team']
                        player['role'], proposer['role'] = proposer['role'], player['role']
                        player['ready'] = proposer['ready'] = False
                        room.offers.clear()
                    else:
                        await proposer['ws'].send_json(dict(event='notice', message='Échange refusé.'))
            elif command.get('type') == 'reset' and room.phase in ('finished', 'cancelled'):
                room.reset()
            elif command.get('type') == 'ready' and room.phase == 'lobby' and isinstance(command.get('ready'), bool):
                player['ready'] = command['ready']
                if len(room.players) == 6 and all(p['ready'] and p['connected'] for p in room.players):
                    room.phase, room.countdown = 'countdown', 3.0
            elif command.get('type') == 'input' and room.phase == 'racing':
                fields = (('accelerate', 'brake', 'boost'), ('left', 'right'), ('aim_left', 'aim_right', 'shoot', 'aim_center'))[player['role']]
                if any(key in command and not isinstance(command[key], bool) for key in ('accelerate', 'brake', 'boost', 'left', 'right', 'aim_left', 'aim_right', 'shoot', 'aim_center')):
                    continue
                player['last_input'] = time.monotonic()
                controls = room.cars[player['team']]['controls']
                for key in fields:
                    value = command.get(key, False)
                    controls[key] = controls.get(key, False) or value if key == 'boost' else value
    finally:
        if player is not None:
            room.neutralize(player)
            room.offers = {target: source for target, source in room.offers.items() if target != player['id'] and source != player['id']}
            if room.phase == 'lobby' or room.phase == 'countdown' and not room.started:
                room.players.remove(player)
                room.phase = 'lobby'
                for p in room.players:
                    p['ready'] = False
            else:
                player.update(connected=False, ws=None)
                if room.phase in ('racing', 'countdown'):
                    room.phase = 'paused'
            if all(not p['connected'] for p in room.players) and room.phase != 'paused':
                rooms.pop(code, None)
    return ws


async def simulation(app):
    loop = asyncio.get_running_loop()
    count = 0
    while True:
        started = loop.time()
        count += 1
        for code, room in list(app[ROOMS].items()):
            room.tick()
            if count % 3 == 0:
                message = json.dumps(room.snapshot(code))
                for p in room.players:
                    if p['connected'] and not p['ws'].closed:
                        try:
                            await p['ws'].send_str(message)
                        except ConnectionError:
                            pass
            if room.phase == 'cancelled' and all(not p['connected'] for p in room.players):
                app[ROOMS].pop(code, None)
        await asyncio.sleep(max(0, DT - (loop.time() - started)))


async def lifecycle(app):
    task = asyncio.create_task(simulation(app))
    yield
    task.cancel()
    try:
        await task
    except asyncio.CancelledError:
        pass


async def index(request):
    return web.FileResponse(WEB / 'index.html')


def create_app():
    app = web.Application()
    app[ROOMS] = {}
    app.cleanup_ctx.append(lifecycle)
    app.router.add_get('/ws', socket)
    app.router.add_get('/', index)
    app.router.add_static('/', WEB)
    return app


if __name__ == '__main__':
    host, port = os.environ.get('SERVER_ADDR', '0.0.0.0:8080').rsplit(':', 1)
    web.run_app(create_app(), host=host, port=int(port))
