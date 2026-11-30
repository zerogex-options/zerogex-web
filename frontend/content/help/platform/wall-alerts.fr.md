# Alertes de murs

*Recevez une alerte quand le prix atteint un mur call ou put, le casse ou rebondit dessus : dans l'application, par e-mail ou dans votre propre canal Discord ou Slack.*

---

## Ce que font les alertes de murs

Choisissez un symbole et son mur call, son mur put ou les deux, et ZeroGEX vous prévient quand le prix y arrive. Vous choisissez ce dont vous voulez être averti : le prix qui atteint le mur, le mur qui casse, ou le mur qui tient après un contact.

Une alerte porte sur le mur, pas sur un prix fixe. Elle suit le mur du jour : vous la créez une fois, et elle continue de fonctionner d'une séance à l'autre.

Les alertes de murs sont incluses dans toutes les formules payantes, Basic et Pro. Avec la formule gratuite, la page des alertes montre ce qu'elles font et renvoie vers les formules. C'est une fonction distincte des [déclenchements de signaux](/help/platform/alerts), qui ne s'affichent que dans l'application.

Les alertes de murs ne couvrent que les murs call et put. Il n'existe pas d'alerte ZeroGEX pour le gamma flip, le max pain ou un prix que vous choisissez vous-même. Plusieurs outils de graphiques de la page [Intégrations](/integrations) peuvent vous alerter sur votre propre plateforme quand le prix atteint l'un des niveaux qu'ils tracent.

## Créer une alerte

1. Ouvrez [Alertes de murs](/account/alerts). Vous pouvez aussi y accéder par la cloche de l'en-tête du site, la section **Alertes de murs** de votre page [Compte](/account), ou la petite cloche des cartes **Call Wall** et **Put Wall** dans le bandeau des niveaux (sur le Tableau de bord principal, le Gamma Terminal et d'autres pages). Cette cloche ouvre l'éditeur avec le symbole et le mur déjà choisis.
2. Cliquez sur **Nouvelle alerte**, ou sur **M'alerter** à côté d'un mur sous **Les murs du jour**.
3. Choisissez le **Symbole**, puis le **Mur** : **Mur call**, **Mur put** ou **Les deux**.
4. Sous **M'alerter quand**, cochez les événements voulus.
5. Réglez la **Force minimale du mur** et le **Filtre anti-bruit**, et si vous le souhaitez la **Tolérance de contact** (tout est expliqué plus bas). **Équilibré** est un bon point de départ.
6. Sous **Recevoir par**, laissez **Dans l'app** activé, et ajoutez **E-mail** ou **Discord ou Slack** si vous voulez des alertes loin de l'écran.
7. Sous **Durée**, choisissez **Tous les jours** ou **Aujourd'hui seulement**, puis cliquez sur **Enregistrer l'alerte**.

Pendant l'édition, l'encadré **En ce moment** montre le mur du jour pour ce symbole, sa force, et si cette alerte se déclencherait dessus. Si vous n'avez encore aucune alerte, la page en propose trois pour commencer : le mur put SPX pour les murs forts uniquement, les murs call et put SPY en Équilibré, et les murs QQQ pour les cassures uniquement.

Le menu **Symbole** liste tous les symboles couverts par les alertes, dont SPX, SPY, NDX et QQQ. Vous tradez ES ou NQ ? Placez l'alerte sur SPX ou NDX : les murs des futures sont déduits des options sur indice. La cloche d'une carte de mur ES ou NQ le fait pour vous.

## Quand chaque événement se déclenche

**Le prix atteint le mur.** Le prix atteint le mur, ou entre dans votre tolérance de contact, après s'en être approché. Les allers-retours autour d'un mur comptent pour une seule alerte, pas une par tick : le mur ne se réarme que lorsque le prix s'en éloigne nettement, et cette distance s'ajuste à la vitesse du marché. Quand le prix revient plus tard dans la journée pour un nouveau test, l'alerte indique de quel test il s'agit.

**Le mur casse.** Une cassure exige plusieurs clôtures 1 minute consécutives au-delà du mur, d'une marge ajustée à la volatilité : une mèche ou une fausse cassure ne comptent pas. Le nombre de clôtures dépend du filtre anti-bruit. Un mur cassé reste silencieux le reste de la journée, et une cassure n'est jamais retenue par une pause.

**Le mur tient.** Après un contact, le prix clôture nettement à l'écart du mur. Une tenue n'est envoyée qu'après un contact pour lequel vous avez été alerté.

## Des filtres pour rester au calme

### Force minimale du mur

Chaque mur est classé selon son gamma en dollars par rapport aux murs du même symbole sur les 30 derniers jours à la même heure : *Fort* veut donc dire la même chose sur SPY et sur NDX. Placez le curseur sur le plus petit mur dont vous voulez être averti :

| Réglage | Alerte pour les murs à partir du |
| --- | --- |
| N'importe quel mur | Aucun minimum |
| Modéré ou plus | 25e centile |
| Au-dessus de la normale ou plus | 50e centile |
| Fort ou plus | 75e centile (le quart supérieur) |
| Très fort ou plus | 90e centile |

Un mur dont la force n'est pas encore évaluée s'affiche *Non évalué*, et aucun réglage au-dessus de **N'importe quel mur** ne déclenchera d'alerte dessus.

### Filtre anti-bruit

| Filtre anti-bruit | Ce qu'il fait |
| --- | --- |
| Réactif | Alerte la plus précoce. Alerte à l'approche ; cassure confirmée par 3 clôtures. Plus d'alertes. |
| Équilibré | Recommandé. Le prix doit atteindre le mur ; cassure confirmée par 5 clôtures ; pause de 20 minutes. |
| Prudent | Le moins d'alertes. Le prix doit nettement s'éloigner avant une nouvelle alerte ; une cassure exige 10 clôtures. |

Les distances de chaque filtre s'ajustent à la vitesse du marché, pour juger équitablement une matinée calme et un après-midi rapide.

### Tolérance de contact

À quelle distance le prix doit venir pour que le contact compte : un rejet à quelques cents du mur déclenche quand même l'alerte. **Auto** suit le filtre anti-bruit, ou vous pouvez choisir une tolérance fixe, exprimée en pourcentage du mur. Plus large prévient plus tôt et capte plus de quasi-contacts ; plus étroite attend un vrai contact. L'éditeur montre ce que votre réglage représente sur le mur du jour : sur un mur SPX à 7,700, 0,05 % font environ 3,9 points.

## Où les alertes vous parviennent

Sous **Recevoir par**, choisissez un ou plusieurs canaux :

- **Dans l'app** - la cloche de l'en-tête affiche vos dernières alertes avec le nombre de non lues, et une fenêtre apparaît tant que ZeroGEX est ouvert. La liste **Alertes récentes** de la page des alertes les conserve aussi.
- **E-mail** - nécessite une adresse e-mail vérifiée. Les alertes de la même minute arrivent dans un seul e-mail.
- **Discord ou Slack** - publie dans votre propre canal, un message par groupe d'alertes, avec le même texte que l'e-mail. Connectez d'abord le canal (voir [Connecter Discord ou Slack](/help/platform/wall-alerts#connecter-discord-ou-slack)).
- **SMS** - affiché *Bientôt*. Il n'est pas encore sélectionnable.

Les e-mails d'alerte et les messages Discord ou Slack sont en anglais, comme tous les e-mails de ZeroGEX.

Les **Notifications du bureau** sont un interrupteur distinct sur la page des alertes, à activer navigateur par navigateur. Une fois activées, une alerte qui arrive alors que ZeroGEX est ouvert dans un onglet en arrière-plan s'affiche aussi en notification système. Elles ne fonctionnent que tant que ZeroGEX est ouvert dans un onglet du navigateur ; pour être alerté quand il est fermé, utilisez l'e-mail ou Discord ou Slack. Si votre navigateur les bloque, autorisez les notifications pour ce site dans ses réglages.

### Arrêter les e-mails d'alerte

Chaque e-mail d'alerte contient le lien **Stop wall-alert emails**. Après confirmation, l'e-mail est désactivé sur toutes vos alertes de murs ; les alertes continuent dans l'application, et les autres e-mails de ZeroGEX ne changent pas. Le bouton de désabonnement de votre messagerie fait la même chose. Pour couper l'e-mail sur une seule alerte, modifiez plutôt cette alerte et décochez **E-mail**.

### Connecter Discord ou Slack

1. Copiez une adresse de webhook pour le canal. Dans Discord : Modifier le salon → Intégrations → Webhooks → Nouveau webhook → Copier l'URL du webhook. Dans Slack : créez une app avec les Incoming Webhooks activés, ajoutez un webhook au canal et copiez son URL.
2. Collez-la sous **Discord et Slack** sur la page des alertes et cliquez sur **Connecter**. ZeroGEX envoie un message de test au canal avant de l'enregistrer.
3. Sur chaque alerte que vous voulez y publier, cochez **Discord ou Slack** sous **Recevoir par**.

Un seul webhook peut être connecté à la fois : **Remplacer** le change, et **Envoyer un test** le vérifie quand vous le souhaitez. Si le webhook est supprimé côté Discord ou Slack, les publications s'arrêtent et la page des alertes demande une nouvelle adresse.

## Ce que dit une alerte

Une alerte commence par l'événement, par exemple *SPX : mur put à 7,800 atteint*, puis ce qu'a fait le prix : lors d'un contact, le prix et sa distance au mur. En dessous figurent la force du mur (par exemple *Mur fort · 88e centile sur les 30 derniers jours à cette heure*) et, le cas échéant, de quel test de la journée il s'agit ou, après une cassure, où se trouve désormais le mur suivant.

Lors d'un contact, quand notre échantillon de recherche est assez grand, une ligne **Historique** indique à quelle fréquence les murs call ou put de ce symbole ont cédé dans un délai donné après un test, en général une heure. C'est un taux de base pour le symbole, pas une prévision pour ce mur. [À quelle fréquence les gamma walls cèdent-ils vraiment ?](/education/how-often-do-gamma-walls-break) explique à quelle fréquence les murs cèdent, et ce qui permettait ou non de le prévoir.

Les alertes sont des données de marché informatives, pas un conseil financier.

## Quand les alertes fonctionnent

Les alertes fonctionnent uniquement pendant la séance régulière, de 9h30 à 16h00 ET. En cas de retard du flux de données, les alertes sont suspendues plutôt qu'envoyées en retard.

Une alerte réglée sur **Tous les jours** fonctionne chaque jour de bourse jusqu'à ce que vous la mettiez en pause ou la supprimiez. **Aujourd'hui seulement** reste active jusqu'à la clôture de la séance, puis se désactive d'elle-même ; réactivez-la n'importe quel jour pour la relancer.

Chaque alerte sous **Vos alertes** a un interrupteur (**Active** ou **En pause**), ainsi que **Modifier** et **Supprimer**. Si votre formule expire, vos alertes sont conservées et reprennent d'elles-mêmes dès qu'elle est de nouveau active.

## Les alertes de murs via l'API (Pro)

Avec Pro, votre propre code peut recevoir chaque alerte de mur dès qu'elle se déclenche, avec votre clé API et sans alerte enregistrée : `GET /api/alerts/walls/stream` les pousse en Server-Sent Events, et `GET /api/alerts/walls/events` les sert par pages si vous préférez interroger. Voir [Accès API et clés](/help/platform/api-access#polling-vs-streaming).

## Voir aussi

- [Alertes de signaux](/help/platform/alerts)
- [Préférences e-mail](/help/platform/email-preferences)
- [Utiliser le Gamma Terminal](/help/platform/gamma-terminal)
- [Accès API et clés (Pro)](/help/platform/api-access)
