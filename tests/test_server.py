import asyncio
import importlib.util
import unittest
from pathlib import Path

from aiohttp.test_utils import TestClient, TestServer

spec = importlib.util.spec_from_file_location('woria', Path(__file__).resolve().parents[1] / 'server' / 'main.py')
woria = importlib.util.module_from_spec(spec)
spec.loader.exec_module(woria)


class ServerTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.client = TestClient(TestServer(woria.create_app()))
        await self.client.start_server()
        self.sockets = []

    async def asyncTearDown(self):
        for ws in self.sockets:
            await ws.close()
        await self.client.close()

    async def join(self, **data):
        ws = await self.client.ws_connect('/ws')
        self.sockets.append(ws)
        await ws.send_json(dict(type='join', room='test', name='Alice', **data))
        return ws, await ws.receive_json()

    async def test_http_and_multiplayer(self):
        response = await self.client.get('/')
        self.assertEqual(response.status, 200)
        self.assertIn('Woria Kwart', await response.text())
        players = [await self.join() for _ in range(6)]
        self.assertEqual([(p['team'], p['role']) for _, p in players],
                         [(0, 'speed'), (1, 'speed'), (0, 'steering'), (1, 'steering'), (0, 'shooter'), (1, 'shooter')])
        extra, error = await self.join()
        self.assertEqual(error['event'], 'error')
        for ws, _ in players:
            await ws.send_json(dict(type='ready', ready=True))
        await asyncio.sleep(.1)
        room = self.client.server.app[woria.ROOMS]['test']
        self.assertEqual(room.phase, 'countdown')
        room.phase, room.started = 'racing', True
        await players[0][0].send_json(dict(type='input', accelerate=True))
        await asyncio.sleep(.1)
        self.assertGreater(room.cars[0]['speed'], 0)
        await players[0][0].close()
        await asyncio.sleep(.05)
        self.assertEqual(room.phase, 'paused')
        _, joined = await self.join(token=players[0][1]['token'])
        self.assertEqual(joined['token'], players[0][1]['token'])
        self.assertEqual(room.phase, 'countdown')
        self.assertFalse(room.cars[0]['controls'].get('accelerate', False))

    async def test_slots_exchange_and_rematch(self):
        first, one = await self.join()
        second, two = await self.join()
        room = self.client.server.app[woria.ROOMS]['test']
        await first.send_json(dict(type='slot', team=0, role=2))
        await asyncio.sleep(.05)
        self.assertEqual((room.players[0]['team'], room.players[0]['role']), (0, 2))
        await first.send_json(dict(type='slot', team=1, role=0))
        await asyncio.sleep(.05)
        self.assertEqual(room.offers[two['id']], one['id'])
        await second.send_json(dict(type='offer_reply', id=one['id'], accept=True))
        await asyncio.sleep(.05)
        self.assertEqual((room.players[0]['team'], room.players[0]['role']), (1, 0))
        self.assertEqual((room.players[1]['team'], room.players[1]['role']), (0, 2))
        room.phase = 'finished'
        room.cars[0]['lap'] = 3
        await first.send_json(dict(type='reset'))
        await asyncio.sleep(.05)
        self.assertEqual(room.phase, 'lobby')
        self.assertEqual(room.cars[0]['lap'], 0)
        self.assertFalse(any(p['ready'] for p in room.players))

    async def test_role_isolation_and_stale_inputs(self):
        players = [await self.join() for _ in range(6)]
        room = self.client.server.app[woria.ROOMS]['test']
        room.phase, room.started = 'racing', True
        await players[0][0].send_json(dict(type='input', accelerate=True))
        await players[2][0].send_json(dict(type='input', left=True))
        await players[4][0].send_json(dict(type='input', shoot=True, brake=True))
        await asyncio.sleep(.1)
        controls = room.cars[0]['controls']
        self.assertTrue(controls['accelerate'])
        self.assertTrue(controls['left'])
        self.assertTrue(controls['shoot'])
        self.assertFalse(controls.get('brake', False))
        room.players[0]['last_input'] -= 2
        room.tick()
        self.assertFalse(controls['accelerate'])


class SimulationTest(unittest.TestCase):
    def test_hits_penalty_and_recovery(self):
        room = woria.Room()
        room.phase = 'racing'
        target = room.cars[1]
        for remaining in (2, 1, 0):
            room.bullets.append(dict(id=3-remaining, team=0, x=target['x'], y=target['y'], vx=0, vy=0, ttl=1))
            room.tick()
            self.assertEqual(target['hp'], remaining)
        self.assertGreater(target['penalty_remaining'], 0)
        room.bullets.append(dict(id=4, team=0, x=target['x'], y=target['y'], vx=0, vy=0, ttl=1))
        room.tick()
        self.assertEqual(target['hp'], 0)
        for _ in range(125):
            room.tick()
        self.assertEqual(target['hp'], 3)

    def test_checkpoint_sequence_and_finish(self):
        import math
        room = woria.Room()
        room.phase = 'racing'
        car = room.cars[0]
        car['lap'] = 2
        for angle in (1.7, 3.2, 4.8, .1):
            car['x'], car['y'] = 44 * math.cos(angle), 44 * math.sin(angle)
            room.tick()
        self.assertEqual(car['lap'], 3)
        self.assertEqual(room.phase, 'finished')
