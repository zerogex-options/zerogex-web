# Alertas de muros

*Recibe una alerta cuando el precio llegue a un muro call o put, lo rompa o rebote en él: en la app, por correo electrónico o en tu propio canal de Discord o Slack.*

---

## Qué hacen las alertas de muros

Elige un símbolo y su muro call, su muro put o ambos, y ZeroGEX te avisa cuando el precio llega allí. Tú decides de qué quieres enterarte: de que el precio llegue al muro, de que el muro se rompa o de que aguante después de un contacto.

Una alerta se fija en el muro, no en un precio fijo. Sigue el muro de cada día, así que la configuras una vez y sigue funcionando de una sesión a la siguiente.

Las alertas de muros vienen con todos los planes de pago, Basic y Pro. En el plan gratuito, la página de alertas muestra lo que hacen y enlaza a los planes. Son una función aparte de los [disparadores de señales](/help/platform/alerts), que solo aparecen dentro de la app.

Las alertas de muros cubren solo los muros call y put. No hay alerta de ZeroGEX para el gamma flip, el max pain ni un precio que elijas tú. Varias de las herramientas de gráficos de la página [Integraciones](/integrations) pueden avisarte en tu propia plataforma cuando el precio llega a uno de los niveles que dibujan.

## Configurar una alerta

1. Abre [Alertas de muros](/account/alerts). También llegas desde la campana del encabezado, la sección **Alertas de muros** de tu página [Cuenta](/account) o la pequeña campana de las tarjetas **Call Wall** y **Put Wall** en la franja de niveles (en el Panel principal, el Gamma Terminal y otras páginas). Esa campana abre el editor con el símbolo y el muro ya elegidos.
2. Haz clic en **Nueva alerta**, o en **Avisarme** junto a un muro en **Los muros de hoy**.
3. Elige el **Símbolo** y luego el **Muro**: **Muro call**, **Muro put** o **Ambos**.
4. En **Avisarme cuando**, marca los eventos que quieras.
5. Ajusta la **Fuerza mínima del muro** y el **Filtro de ruido** y, si quieres, la **Tolerancia de contacto** (todo se explica más abajo). **Equilibrado** es un buen punto de partida.
6. En **Recibir en**, deja **En la app** activado y añade **Correo** o **Discord o Slack** si quieres alertas lejos de la pantalla.
7. En **Duración**, elige **Todos los días** o **Solo hoy** y haz clic en **Guardar alerta**.

Mientras editas, el recuadro **Ahora mismo** muestra el muro de hoy de ese símbolo, su fuerza y si esta alerta saltaría con él. Si aún no tienes alertas, la página ofrece tres para empezar: el muro put de SPX solo con muros fuertes, los muros call y put de SPY en Equilibrado y los muros de QQQ solo para rupturas.

El menú **Símbolo** muestra todos los símbolos con alertas, entre ellos SPX, SPY, NDX y QQQ. ¿Operas ES o NQ? Pon la alerta en SPX o NDX: los muros de los futuros se derivan de las opciones del índice. La campana de una tarjeta de muro de ES o NQ lo hace por ti.

## Cuándo salta cada evento

**El precio llega al muro.** El precio llega al muro, o queda dentro de tu tolerancia de contacto, tras acercarse. El vaivén en torno a un muro es una sola alerta, no una por tick: el muro se rearma solo cuando el precio se aleja con claridad, y esa distancia se ajusta a la velocidad del mercado. Si el precio vuelve más tarde para otra prueba, la alerta dice qué prueba del día es.

**El muro se rompe.** Una ruptura necesita varios cierres de 1 minuto seguidos más allá del muro, por un margen ajustado a la volatilidad, así que una mecha o una falsa ruptura no cuentan. Cuántos cierres hacen falta depende del filtro de ruido. Un muro roto queda en silencio el resto del día, y una ruptura nunca se retiene por una pausa.

**El muro aguanta.** Tras un contacto, el precio cierra lejos del muro con un margen claro. El aguante solo se envía tras un contacto del que recibiste alerta.

## Filtros que mantienen la calma

### Fuerza mínima del muro

Cada muro se clasifica por su gamma en dólares frente a los muros del mismo símbolo en los últimos 30 días a la misma hora, así que *Fuerte* significa lo mismo en SPY que en NDX. Pon el control deslizante en el muro más pequeño del que quieras enterarte:

| Ajuste | Avisa de muros a partir de |
| --- | --- |
| Cualquier muro | Sin mínimo |
| Moderado o más | El percentil 25 |
| Por encima de lo típico o más | El percentil 50 |
| Fuerte o más | El percentil 75 (el cuartil superior) |
| Muy fuerte o más | El percentil 90 |

Un muro cuya fuerza aún no está calificada aparece como *Sin calificar*, y ningún ajuste por encima de **Cualquier muro** avisará de él.

### Filtro de ruido

| Filtro de ruido | Qué hace |
| --- | --- |
| Reactivo | Aviso más temprano. Alerta mientras el precio se acerca; rupturas con 3 cierres. Más alertas. |
| Equilibrado | Recomendado. El precio debe llegar al muro; rupturas con 5 cierres; pausa de 20 minutos. |
| Conservador | Menos alertas. El precio debe alejarse bastante antes de una nueva alerta; las rupturas necesitan 10 cierres. |

Las distancias de cada filtro se ajustan a la velocidad del mercado, así una mañana tranquila y una tarde rápida se juzgan con justicia.

### Tolerancia de contacto

Cuánto debe acercarse el precio para que cuente como contacto, así un rechazo a pocos centavos del muro también avisa. **Auto** sigue al filtro de ruido, o puedes elegir una tolerancia fija, expresada como porcentaje del muro. Más amplia avisa antes y capta más roces; más estrecha espera un contacto real. El editor muestra lo que significa tu ajuste en el muro de hoy: en un muro de SPX en 7,700, 0,05 % son unos 3,9 puntos.

## Dónde te llegan las alertas

En **Recibir en**, elige una o varias opciones:

- **En la app** - la campana del encabezado muestra tus últimas alertas con el número de no leídas, y aparece un aviso emergente mientras ZeroGEX está abierto. La lista **Alertas recientes** de la página de alertas también las guarda.
- **Correo** - requiere una dirección de correo verificada. Las alertas del mismo minuto llegan en un solo correo.
- **Discord o Slack** - publica en tu propio canal, un mensaje por cada grupo de alertas, con el mismo texto que el correo. Conecta antes el canal (consulta [Conectar Discord o Slack](/help/platform/wall-alerts#conectar-discord-o-slack)).
- **SMS** - aparece como *Próximamente*. Todavía no se puede seleccionar.

Los correos de alertas y los mensajes en Discord o Slack llegan en inglés, como todos los correos de ZeroGEX.

Las **Notificaciones de escritorio** son un interruptor aparte en la página de alertas, que se activa en cada navegador. Con ellas activadas, una alerta que llega mientras ZeroGEX está abierto en una pestaña en segundo plano también aparece como notificación del sistema. Solo funcionan mientras ZeroGEX está abierto en una pestaña del navegador; para recibir alertas con la página cerrada, usa el correo o Discord o Slack. Si tu navegador las bloquea, permite las notificaciones de este sitio en su configuración.

### Dejar de recibir correos de alertas

Cada correo de alerta incluye el enlace **Stop wall-alert emails**. Al confirmar, el correo se desactiva en todas tus alertas de muros; las alertas siguen funcionando en la app y los demás correos de ZeroGEX no cambian. El botón para darte de baja de tu aplicación de correo hace lo mismo. Para desactivar el correo en una sola alerta, edítala y desmarca **Correo**.

### Conectar Discord o Slack

1. Copia una dirección de webhook para el canal. En Discord: Editar canal → Integraciones → Webhooks → Nuevo webhook → Copiar URL del webhook. En Slack: crea una app con Incoming Webhooks activados, añade un webhook al canal y copia su URL.
2. Pégala en **Discord y Slack** en la página de alertas y haz clic en **Conectar**. ZeroGEX envía un mensaje de prueba al canal antes de guardarla.
3. En cada alerta que quieras publicar allí, marca **Discord o Slack** en **Recibir en**.

Solo puede haber un webhook conectado a la vez: **Reemplazar** lo cambia, y **Enviar prueba** lo comprueba cuando quieras. Si el webhook se elimina en Discord o Slack, las publicaciones se pausan y la página de alertas pide una dirección nueva.

## Qué te dice una alerta

Una alerta empieza por el evento, por ejemplo *SPX: alcanzó el muro put en 7,800*, y luego lo que hizo el precio: en un contacto, el precio y a qué distancia está del muro. Debajo aparecen la fuerza del muro (por ejemplo *Muro fuerte · percentil 88 frente a los últimos 30 días a esta hora*) y, cuando corresponde, qué prueba del día es o, tras una ruptura, dónde está ahora el siguiente muro.

En un contacto, cuando nuestra muestra de investigación es lo bastante grande, una línea **Historial** añade con qué frecuencia los muros call o put de ese símbolo se rompieron dentro de un plazo fijo tras una prueba, normalmente una hora. Es una tasa base del símbolo, no un pronóstico para este muro. [¿Con qué frecuencia se rompen realmente los gamma walls?](/education/how-often-do-gamma-walls-break) explica con qué frecuencia se rompen los muros y qué predijo las rupturas y qué no.

Las alertas son datos de mercado informativos, no asesoramiento financiero.

## Cuándo funcionan las alertas

Las alertas funcionan solo en la sesión regular, de 9:30 a 16:00 ET. Si el flujo de datos se retrasa, las alertas se pausan en lugar de enviar avisos desfasados.

Una alerta configurada en **Todos los días** funciona cada día de mercado hasta que la pauses o la elimines. **Solo hoy** funciona hasta el cierre de esa sesión y luego se desactiva sola; vuelve a activarla cualquier día para usarla otra vez.

Cada alerta en **Tus alertas** tiene un interruptor (**Activa** o **En pausa**), además de **Editar** y **Eliminar**. Si tu plan vence, tus alertas se conservan y se reanudan solas cuando vuelva a estar activo.

## Alertas de muros por la API (Pro)

Con Pro, tu propio código puede recibir cada alerta de muro en el momento en que salta, con tu clave API y sin alertas guardadas: `GET /api/alerts/walls/stream` las envía como Server-Sent Events, y `GET /api/alerts/walls/events` las sirve por páginas si prefieres consultar. Consulta [Acceso y claves de la API](/help/platform/api-access#polling-vs-streaming).

## Ver también

- [Alertas de señales](/help/platform/alerts)
- [Preferencias de correo electrónico](/help/platform/email-preferences)
- [Usar el Gamma Terminal](/help/platform/gamma-terminal)
- [Acceso y claves de la API (Pro)](/help/platform/api-access)
