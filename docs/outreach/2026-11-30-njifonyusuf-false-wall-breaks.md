# njifonyusuf01@icloud.com: "how do you know a wall break is false?" (2026-11-30)

They wrote in French, so the draft is in French with "vous" (the register the
site's French pages use), with an English translation line for line. Each
paragraph is a single line with no hard wrapping, so it pastes straight into a
mail client.

**Inbound.** Mon Nov 30, 4:09 PM, to Support, from "Memphis Depay"
<njifonyusuf01@icloud.com>. The whole question is in the subject line; the body
is only "Envoyé de mon iPhone".

> Bonsoir il est important de se concentrer sur les zone de call wall et put
> wall et comment savoir la cassure de se prix peut être fausse

("Good evening, it's important to focus on the call wall and put wall zones,
and how to know whether a break of that price could be false.")

> **Status:** drafted 2026-11-30, not sent.

## The read

- **The honest answer is our own wall study, and the site already says it in
  French.** You can't know in advance. Of the nineteen things measured about
  individual walls, none told us which ones would break; S&P walls held about
  two times in three within the hour, Nasdaq walls about half
  (`how-often-do-gamma-walls-break.md`). The draft leads with that, then gives
  the three things the articles stand behind: a first print through the wall
  isn't a break (failed breakouts often hold 10 to 15 minutes, and the study
  required 10 straight closes), size for the index's base rate, and read the
  gamma flip for what hedging does after a break, not for the odds.
- **Wall alerts are the product's answer to "wait for confirmation".** The
  break event needs several straight 1-minute closes beyond the wall: 3, 5 or
  10 by noise filter, and "Prudent" (Conservative) is the study's 10. Basic and
  Pro. The draft quotes the French UI labels from
  `frontend/app/account/alerts/WallAlertsClient.i18n.ts`: « Le mur casse »,
  « Filtre anti-bruit », « Prudent ».
- **Trap Detection is left out on purpose.** It's the Pro signal pitched as
  catching the fake, but its inputs (long gamma, strengthening gamma, a static
  wall) are among the features that didn't predict breaks, and
  `docs/wall-claims-audit.md` section 1 notes that "likely to fail" has no
  measurement behind it. Offering it as the answer to this question would
  claim what we haven't measured.
- **No name in the greeting.** The display name is a pro footballer's; the
  address reads like a real name (Yusuf Njifon?), but that's a guess. The
  draft opens with "Bonjour,". Add a name if you know them.
- **Plan unknown.** I can't see the auth database from here, so the alerts
  paragraph works whether or not they're a member ("Si vous avez une formule
  Basic ou Pro").
- **"Puis rechargez la page" is needed.** Checked today on a simulated iPhone:
  tapping FR in the menu switches the menus, but the article text stays in
  English until the page reloads. Both article links return 200 and serve
  their French text once the language is set. The alerts link sends a
  signed-out visitor to sign in, then back to the alerts page.

## Draft (French, to send)

Reply in the same thread.

Bonjour,

Réponse courte : on ne peut pas savoir à l'avance, avec certitude, si une cassure sera fausse. Nous l'avons mesuré : 737 tests de call walls et de put walls, sur SPY, SPX, QQQ et NDX. Dans l'heure qui suit un test, les walls du S&P 500 (SPX, SPY) ont tenu environ deux fois sur trois, et ceux du Nasdaq (QQQ, NDX) environ une fois sur deux. Sur les 19 éléments que nous avons mesurés pour chaque wall (sa taille, le gamma flip, le Net GEX, le déplacement du wall, le flux d'ordres sur le strike, l'heure de la journée, etc.), aucun ne permettait de savoir à l'avance lesquels allaient casser. Un wall donne donc une probabilité, pas une prédiction.

Ce qui aide en pratique :

1. Ne prenez pas le premier passage au-delà du wall pour une cassure. Les fausses cassures dépassent souvent le niveau et tiennent 10 à 15 minutes avant de se retourner. Dans notre étude, une cassure ne comptait qu'après 10 clôtures 1 minute consécutives au-delà du wall, et même cela ne garantit rien.

2. Tenez compte de l'indice que vous tradez. Un call wall sur SPX et un call wall sur QQQ ne sont pas le même pari : sur QQQ, c'est presque pile ou face. Adaptez la taille de votre position en conséquence.

3. Regardez le gamma flip. Il ne change pas la probabilité qu'un wall casse, mais il indique dans quel sens pousse le hedging des dealers : au-dessus du flip, selon notre modèle, il tend à freiner le mouvement ; en dessous, il peut l'amplifier une fois le wall cassé.

Si vous avez une formule Basic ou Pro, les alertes de murs peuvent attendre cette confirmation à votre place. L'alerte « Le mur casse » ne part qu'après plusieurs clôtures 1 minute consécutives au-delà du wall, donc une simple mèche ne la déclenche pas. Avec le filtre anti-bruit « Prudent », elle exige 10 clôtures, comme dans notre étude : https://zerogex.io/account/alerts

Deux articles expliquent tout cela en détail, et ils existent en français : choisissez « FR » dans le menu du site, puis rechargez la page.

À quelle fréquence les gamma walls cèdent-ils vraiment ? https://zerogex.io/education/how-often-do-gamma-walls-break

Pourquoi les breakouts échouent-ils ? https://zerogex.io/education/why-do-breakouts-fail

Bien à vous,
Michael
Fondateur, ZeroGEX

## English translation (not to send)

Hi,

Short answer: there's no way to know for sure in advance whether a break will be false. We measured it: 737 tests of call walls and put walls, on SPY, SPX, QQQ and NDX. Within an hour of a test, S&P 500 walls (SPX, SPY) held about two times in three, and Nasdaq walls (QQQ, NDX) about one time in two. Of the 19 things we measured about each wall (its size, the gamma flip, Net GEX, whether the wall was moving, order flow at the strike, time of day, etc.), none told us in advance which ones would break. So a wall gives you a probability, not a prediction.

What helps in practice:

1. Don't take the first move through the wall as a break. False breaks often go past the level and hold for 10 to 15 minutes before reversing. In our study, a break only counted after 10 consecutive 1-minute closes beyond the wall, and even that guarantees nothing.

2. Take into account which index you trade. A call wall on SPX and a call wall on QQQ aren't the same bet: on QQQ, it's close to a coin flip. Size your position accordingly.

3. Look at the gamma flip. It doesn't change the odds that a wall breaks, but it tells you which way dealer hedging pushes: above the flip, in our model, it tends to slow the move down; below it, it can amplify the move once the wall breaks.

If you're on a Basic or Pro plan, wall alerts can wait for that confirmation for you. The "The wall breaks" alert only goes out after several consecutive 1-minute closes beyond the wall, so a quick wick doesn't trigger it. With the "Conservative" noise filter, it requires 10 closes, as in our study: https://zerogex.io/account/alerts

Two articles explain all this in detail, and they're available in French: choose "FR" in the site menu, then reload the page.

How Often Do Gamma Walls Actually Break? https://zerogex.io/education/how-often-do-gamma-walls-break

Why Do Breakouts Fail? https://zerogex.io/education/why-do-breakouts-fail

Best regards,
Michael
Founder, ZeroGEX

## If they reply

- **They ask about Trap Detection.** Say what `why-do-breakouts-fail.md` says:
  a Pro score from -100 to +100 designed to flag a break running into these
  conditions, a modeled read and not a calibrated probability. The conditions
  it reads didn't predict wall breaks in the study.
- **They trade ES, NQ or an index CFD.** Futures walls are implied from SPX and
  NDX options, so S&P products take the S&P rate and Nasdaq products the
  Nasdaq rate (the Playbook does the same). The study itself measured SPY,
  SPX, QQQ and NDX only.

## Worth a look later (not urgent)

Switching language on an article page leaves the article in English until a
reload. `setLocale` in `frontend/core/LanguageContext.tsx` writes the `lang`
cookie, but nothing asks the server for the page again, and the article body
is rendered on the server from that cookie. A reader who switches and sees
English may conclude there's no translation. It can wait.
