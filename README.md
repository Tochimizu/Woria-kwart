# Woria Kwart

## Démarrage

Avec Python 3.10 ou plus récent :

```sh
python -m pip install -r requirements.txt
python server/main.py
```

Ouvrir `http://localhost:8080`. Le client 3D et le WebSocket sont servis ensemble. Arrêter le serveur avec Ctrl+C. La variable `SERVER_ADDR` permet de changer l'adresse d'écoute (par exemple `127.0.0.1:8081`).

Pour lancer la vérification du serveur : `python -m unittest discover -s tests -v`.

Avec Docker et Docker Compose, on peut aussi utiliser :

```sh
docker compose up --build -d
```

Le serveur écoute sur `http://localhost:8080` et son WebSocket sur `ws://localhost:8080/ws`. La variable `SERVER_PORT` change le port publié. `docker compose logs -f` affiche les journaux et `docker compose down` arrête le serveur.

Compose crée un réseau dédié sur le sous-réseau `10.245.237.0/24`, même si les plages automatiques de Docker sont épuisées. En cas de conflit avec un autre réseau, choisir un sous-réseau libre avec la variable `WORIA_SUBNET`.

## Jouer à six

Chaque joueur ouvre le site sur son ordinateur, choisit un pseudo et entre le même code de salon. Pour jouer sur le réseau local, partagez l'adresse IP de l'ordinateur qui héberge le serveur, par exemple `http://192.168.1.10:8080` : `localhost` désigne toujours l'ordinateur du joueur. Le bouton du salon permet aussi de copier son lien. Le port doit être accessible entre les ordinateurs.

Deux équipes se partagent trois postes : vitesse, direction et tir. Choisissez une place libre ou cliquez sur un poste occupé pour proposer un échange. Dès que les six joueurs sont prêts, la course de trois tours démarre. Le serveur met la course en pause si un joueur se déconnecte et réserve sa place pendant 30 secondes ; le même onglet tente de se reconnecter automatiquement. Après l'arrivée ou une annulation, un joueur peut ramener tout le monde au salon.

Les touches ci-dessous correspondent aux positions d'un clavier AZERTY. Chaque joueur peut les personnaliser dans le salon ; elles sont conservées dans son navigateur.

| Poste | Commandes par défaut |
| --- | --- |
| Vitesse | Z accélère, S freine, Espace active le boost |
| Direction | Q et D tournent à gauche et à droite |
| Tir | Q et D orientent la visée, Z tire, S recentre |

Le navigateur doit prendre en charge WebGL. Three.js est inclus dans `web/vendor` et ne nécessite pas de connexion à un CDN.

## Protocole WebSocket

Les messages sont des objets JSON. Le premier message crée ou rejoint un salon :

```json
{"type":"join","room":"course1","name":"Alice"}
```

Le serveur renvoie `{"event":"joined","room":"course1","token":"...","team":0,"role":"speed"}`. Conserver le jeton privé pour retrouver son poste après une déconnexion en course : le transmettre dans un nouveau message `join` avec le même salon. Les équipes sont numérotées 0 et 1 ; les postes sont `speed`, `steering` et `shooter`. Un salon accepte six joueurs.

Chaque joueur se déclare prêt avec `{"type":"ready","ready":true}`. Lorsque les six sont prêts, un décompte de trois secondes lance la course. Les commandes sont des états complets pour le poste concerné :

```json
{"type":"input","accelerate":true,"brake":false,"boost":false}
{"type":"input","left":true,"right":false}
{"type":"input","aim_left":false,"aim_right":true,"shoot":true}
```

Les champs omis valent `false`. Le serveur ignore les commandes qui ne correspondent pas au poste et celles reçues hors course. Envoyer un nouvel état quand une touche est relâchée ; `boost` déclenche une activation, tandis que `shoot` maintenu tire dès que le délai le permet. Le client doit aussi relâcher les touches à la perte de focus.

Pendant la course, les états de commande sont à renouveler au moins une fois par seconde ; sinon le serveur neutralise le poste. Le tireur peut envoyer `aim_center: true` pour recentrer sa visée. Au salon, `{"type":"slot","team":0,"role":1}` sélectionne un poste libre ou propose un échange avec son occupant. Celui-ci reçoit un événement `offer` et répond avec `{"type":"offer_reply","id":"…","accept":true}`. Les événements `state` identifient les joueurs par leur `id` public. Après la fin ou l'annulation, `{"type":"reset"}` ramène les joueurs connectés au salon.

Les messages `state` sont diffusés 20 fois par seconde : ils contiennent le salon, `phase`, `countdown`, les joueurs, les deux voitures, les billes, le vainqueur (`0`, `1`, ou `null`) et les dimensions de la piste. La phase `finished` avec un vainqueur `null` indique une égalité. Les coordonnées sont en deux dimensions, l’angle est en radians. La piste provisoire est un anneau centré sur l’origine ; les voitures partent de l’axe positif X et tournent dans le sens trigonométrique. Le serveur valide les trois quarts de tour successifs avant de compter le passage de la ligne.

En course, une déconnexion met la partie en pause pendant 30 secondes au maximum. Le retour de tous les joueurs remet leurs commandes au neutre et lance un nouveau décompte. Sans retour dans le délai, la phase devient `cancelled`.

## État du prototype

Le prototype comprend une piste, deux voitures et six postes. La simulation autoritaire calcule mouvement, freinage, boost, tir, impacts, pénalité et tours ; les paramètres physiques et le tracé restent provisoires. Les performances sur une course complète à six et la limitation du nombre de salons restent à évaluer.
