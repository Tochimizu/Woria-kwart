# Woria Kwart — Cahier des charges

**Version 0.1 · 12 décembre 2026 · Document de travail**

Les exigences de départ reprennent le besoin exprimé. Les autres choix de conception, les paramètres de jeu et les seuils de performance sont proposés pour le prototype.

## 1. Une voiture à trois

Deux équipes de trois joueurs s’affrontent en ligne. Chaque équipe partage une voiture. Pour réussir un dépassement, un joueur dose la vitesse, un autre choisit la trajectoire et le troisième attend le bon moment pour tirer.

### Exigences de départ

Chaque joueur contrôle un seul poste. Les trois postes peuvent agir simultanément. Une bille qui touche la voiture adverse inflige exactement un point de dégât.

Le client HTML5 utilise Three.js pour afficher des modèles 3D simples et une mini-carte. Le serveur Rust doit limiter sa consommation CPU. Le salon indique le poste dès l’arrivée. Les touches sont personnalisables avec une base ZQSD.

### Répartition proposée sur clavier AZERTY

| **Poste**     | **Touches par défaut** | **Effet**                                                     |
|---------------|------------------------|---------------------------------------------------------------|
| **Vitesse**   | Z / S / Espace         | Accélérer, freiner ou déclencher le boost.                    |
| **Direction** | Q / D                  | Braquer à gauche ou à droite.                                 |
| **Tir**       | Q / D et Z             | Orienter le viseur et lancer une bille. S recentre le viseur. |

### Un premier mode à tester

Proposition à valider. Une course de trois tours sur un circuit fermé permet de tester la coordination. La première voiture à franchir la ligne après trois tours valides gagne. Les dégâts font perdre du temps et les six joueurs restent en jeu.

Exemple de jeu. À la sortie du virage, le joueur à la direction redresse la voiture. Son équipier active le boost. Pendant le dépassement, le troisième joueur oriente le viseur sur le côté et tire sans modifier la trajectoire.

### Périmètre de la première version

Un circuit, deux voitures de performances identiques, six navigateurs sur ordinateur et une seule sorte de projectile. Les comptes, les classements, les robots et les circuits supplémentaires pourront attendre les premiers essais.

## 2. Déroulement d’une partie

Les règles et valeurs de cette section sont proposées pour le prototype. Elles pourront évoluer après un essai à six joueurs.

### Du salon au départ

Un joueur crée un salon et partage son code. Chaque participant entre un pseudonyme et reçoit une place libre dans l’équipe la moins remplie. Le salon affiche immédiatement son équipe, son poste, ses touches et les six places.

Avant de se déclarer prêt, chacun peut choisir une place libre ou proposer un échange accepté par les deux joueurs. Tout changement annule le statut prêt des joueurs concernés. Le serveur verrouille les postes lorsque les six joueurs sont prêts et lance un décompte de trois secondes. Un départ du salon annule le décompte.

### Règles de simulation

| **Élément**  | **Comportement proposé**                                                                                                                                                                            |
|--------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| **Conduite** | Relâcher Z laisse ralentir la voiture. S a priorité sur Z et freine jusqu’à l’arrêt. Q et D ensemble ramènent la direction au centre. Les murs gardent la voiture sur la piste.                     |
| **Boost**    | Une pression augmente la vitesse maximale de 25 % et accélère la voiture pendant 2 s. Recharge de 8 s après la fin. Freiner coupe le boost et lance la recharge.                                    |
| **Bille**    | Visée horizontale à 360°. Une pression lance une bille dans la direction affichée. Délai de 1 s entre les tirs. La bille disparaît au premier impact ou après 3 s. Elle ignore sa voiture.          |
| **Dégâts**   | Chaque voiture démarre avec 3 points de vie. À zéro, sa vitesse maximale baisse de 50 % pendant 2 s. Le boost est coupé. Pendant ce délai, la voiture est invulnérable, puis retrouve ses 3 points. |
| **Arrivée**  | Le serveur valide chaque tour après le passage des points de contrôle dans l’ordre et de la ligne dans le bon sens. Si les deux finissent au même pas de simulation, il déclare une égalité.        |

### Interruption et revanche

En cas de déconnexion en course, le serveur suspend la partie et réserve le poste pendant 30 s. Au retour, les commandes sont remises au neutre avant un nouveau décompte. À expiration, la partie est annulée. Après une course terminée, les six joueurs voient le résultat et peuvent revenir au salon pour changer de poste.

## 3. Interface et architecture

### Ce que chaque joueur doit voir

La vue suit la voiture en 3D. Une flèche et un motif distinguent les deux équipes, même sans couleur. La mini-carte montre le tracé, le sens de course et les deux voitures. Le poste, le tour, les points de vie et le temps de pénalité restent visibles.

| **Poste**     | **Informations prioritaires**                                                                                  |
|---------------|----------------------------------------------------------------------------------------------------------------|
| **Vitesse**   | Vitesse actuelle, boost disponible ou secondes de recharge.                                                    |
| **Direction** | Prochain point de contrôle et avertissement de contresens.                                                     |
| **Tir**       | Caméra orientée avec la visée, repère de l’avant de la voiture, disponibilité du tir et confirmation d’impact. |

### Configuration des touches

Depuis le salon, le joueur sélectionne une action puis appuie sur la touche voulue. Un doublon dans un même poste bloque la sauvegarde et indique le conflit. Les postes distincts peuvent réutiliser une touche. Les réglages persistent dans le navigateur et un bouton restaure les valeurs par défaut.

### Répartition technique proposée

Le navigateur HTML5 capte les touches, transmet les actions par WebSocket et interpole les positions reçues pour le rendu Three.js. À la perte de focus, il relâche les actions continues. Les modèles simples et leurs matériaux sont réutilisés.

Le serveur Rust associe chaque connexion à un salon, une voiture et un poste. Il ignore les actions hors poste, les commandes périmées et les tirs trop rapprochés. Il calcule les déplacements, les impacts, les tours et le résultat. Les clients reçoivent le même état de référence.

### Budget CPU à vérifier sur le prototype

Cible initiale de 60 pas de simulation par seconde et 20 envois d’état par seconde. Un pas dispose de 16,7 ms. Viser moins de 8 ms de calcul pour 99 % des pas laisse une marge pour les variations de charge.

Réutiliser les buffers réseau, borner la durée de vie des billes et mettre les salons vides en veille. Mesurer séparément la simulation et la sérialisation avant de choisir les optimisations à poursuivre.

## 4. Validation du prototype

Chaque essai doit produire un résultat observable. Les seuils de performance sont des objectifs à mesurer sur une machine de référence à documenter.

| **Essai**      | **Manipulation**                                                                              | **Résultat attendu**                                                                                                                   |
|----------------|-----------------------------------------------------------------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------|
| **01 Salon**   | Connecter cinq joueurs, puis un sixième et un septième.                                       | Aucun départ à cinq. Six postes distincts sont affichés. Le septième voit « Salon complet ».                                           |
| **02 Rôles**   | Accélérer, braquer et tirer au même instant. Envoyer ensuite un freinage depuis le poste Tir. | Les trois actions valides ont lieu. Le serveur ignore le freinage non autorisé.                                                        |
| **03 Clavier** | Remplacer Z par A, recharger la page, puis restaurer les touches.                             | A reste actif après rechargement. La restauration réactive Z.                                                                          |
| **04 Impacts** | Faire toucher trois billes successives à une voiture intacte.                                 | Les points passent de 3 à 2, 1 puis 0. Une seule pénalité de 2 s est appliquée, puis les 3 points reviennent.                          |
| **05 Boost**   | Activer le boost à pleine vitesse et tenter de le relancer après 5 s.                         | Le plafond monte de 25 % pendant 2 s. La seconde tentative échoue. Le boost revient à 10 s.                                            |
| **06 Course**  | Sauter un point de contrôle, puis terminer trois tours valides.                               | Le tour incomplet est refusé. Les six écrans indiquent le même vainqueur et la même arrivée sur la mini-carte.                         |
| **07 Réseau**  | Déconnecter un joueur pendant 10 s. Répéter pendant 31 s.                                     | Premier essai, reprise au même poste. Second essai, annulation et retour au salon.                                                     |
| **08 CPU**     | Simuler six clients actifs sur un cœur réservé pendant 10 min, avec tirs continus.            | Sur 36 000 pas attendus, au moins 99 % durent moins de 8 ms. Consigner le CPU moyen, le modèle du processeur et les éventuels retards. |

### Ordre de réalisation recommandé

1. Valider le partage des commandes sur une piste simple avec trois clients.  
2. Ajouter la seconde équipe, le salon, la visée, les impacts et le résultat.  
3. Finaliser la mini-carte et les réglages, puis exécuter les huit essais.

### Décision après la première course

Demander à chaque joueur quand il a dû se coordonner avec un équipier. Si le tireur reste souvent sans cible, tester un circuit plus court avant de modifier les dégâts.
