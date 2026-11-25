# Red — tu red de contactos para ser superconector

App web personal (PWA) para mapear tu red, entender sus dinámicas y conectar gente: por negocio, por un favor puntual o por afinidad.

## Qué hace

**Primeros pasos**
- La primera vez, Hoy muestra la guía **Armá tu red** con el avance: traer la agenda (importar o cargar a mano), completar a tus 5 más cercanos, contar un encuentro y, opcional, activar avisos y calendario y pedirle algo a tu agente (la red de agentes viene prendida). Se queda hasta que la terminás o la ocultás. El primer día te saluda por tu nombre. Quien te invitó a Red no cuenta como "tu agenda": ese paso se tilda cuando cargás a tu gente.
- **Recorrido:** la primera vez que entrás, antes de cargar a nadie, arranca solo un recorrido de dos minutos sobre una red de ejemplo de 8 personas: Hoy, contar un encuentro, el mapa, Dinámicas, a quién presentar, ¿Quién hace…?, Ideas, el Copiloto (si hay IA), la red de agentes y el botón de agregar. Resalta una cosa por vez y la explica. Al final, **Borrar ejemplos y empezar** te deja en la guía, o **Seguir mirando** deja la red de ejemplo (son los contactos de la lista `ejemplo`; se borran con un toque desde Hoy). Los contactos de ejemplo no salen de la red de quien los cargó: no aparecen en la red extendida de quien lo invitó, ni en la red de agentes, ni en el archivo para compartir la red, ni en las cuentas colectivas. Se puede saltar, no vuelve a arrancar solo, y queda en Hoy (con la red vacía) y en Ajustes para verlo de nuevo.
- **Con PRO prendido** (viene así; quien administra lo puede apagar), la guía suma un quinto paso opcional, *Pedile algo a tu agente* (buscar un camino, hacer una pregunta o pasar una oportunidad), y el recorrido muestra tres cosas más en la red de agentes: el pedido (y dejarlo en pie), los otros verbos y *Tu agente esta semana*. La primera vez que alguien abre la red de agentes ve además una tarjeta, *Tu agente hace más que buscar*, que se va con **Entendido** o al usar algo de eso. El cierre del recorrido lo dice: con la guía hecha, tu agente ya tiene a quién ofrecer y le podés pedir tu primer camino. Con PRO apagado, la guía tiene cuatro pasos y el recorrido no pasa por la red de agentes.
- **¿Son cercanos?:** la agenda importada arranca toda en *Conocido*, así que el mapa no distingue a tu gente y tu agente (PRO) casi no tiene a quién ofrecer. Con lo que la app ya sabe (encuentros, los mails que anota la conexión con Gmail u Outlook, y las reuniones del calendario y chats que quedaron en la Bandeja), Hoy te avisa cuando hay 3 o más personas que claramente conocés más y te las muestra en una sola pantalla, con cuánto subir a cada una (*Colega* o *Cercano*) y por qué ("5 encuentros · el último: 9 nov"). Destildás a quien no y confirmás. Nunca baja a nadie ni propone *Íntimo*, no cuenta reuniones de más de 8 personas ni lo de hace más de un año, y no vuelve a preguntar por quien ya revisaste en los últimos 6 meses. *Ahora no* lo esconde una semana.
- **Tus más cercanos:** después de importar, elegís de la lista a quién completar y contás en una línea qué hace y qué busca. Arriba van los cercanos y después con los que más hablás. Con la agenda recién importada (sin encuentros todavía) desempata lo que dice la agenda: primero los favoritos de Google, de quién guardaste el cumpleaños o una nota y a quién tenés con más de un medio de contacto; lo que parece un servicio (plomero, taxi, pizzería, "24hs", un número suelto) va al fondo. El orden queda fijo mientras completás, así la lista no salta. Con 3 completos podés tocar **Con 3 alcanza** y el paso queda hecho. En vez de escribirlo vos, **Que {nombre} complete su ficha** le manda por WhatsApp el link para que lo cuente esa persona (ver *Reclamá tu ficha*): queda marcado como cercano, la lista dice *Esperando que la complete* y la barra cuenta cuántos faltan contestar; cuando contesta, cuenta como completo.
- **Alta rápida:** el contacto nuevo pide nombre, cercanía, rubro, qué ofrece y qué busca; el resto está en *Más detalles*. *Guardar y cargar otro* para cargar varios seguidos.
- **Encuentro:** en *Con quién* escribís un nombre y, si no está, lo creás ahí mismo.
- **Red chica:** con menos de 15 contactos el mapa arranca solo, sin vistas ni filtros (se abren con *Vistas y filtros*).
- **Glosario:** un **?** al lado de las palabras propias de la app (puente, temperatura, cercanía, repaso) y completo en Ajustes.

**Idioma**
- Red está en español y en inglés. Se elige sola según el idioma del teléfono o la computadora: **si está en español, español; en cualquier otro idioma, inglés**. En Ajustes → Idioma se puede fijar a mano (Automático, Español, English).
- En inglés cambia todo lo que se lee: la app, el recorrido y la red de ejemplo, los links públicos (confirmar una intro, pedir una, sumarse), los errores, los avisos push, el mail de backup, las respuestas de Claude y el nombre de la app instalada con sus accesos directos (el manifest). Lo que cargaste queda como lo escribiste.
- Para quien toca el código: la interfaz se escribe en español y cada texto va envuelto en `__('texto')` (`public/i18n.js`). La traducción está en `public/en.js`, con el texto en español como clave; `{0}`, `{1}` son los valores y `{1?varios:uno}` resuelve plurales. Lo que no tenga traducción se ve en español, y `npm test` avisa si falta alguna. En el servidor, los avisos usan `tx('texto', …)` y se traducen al idioma de quien los recibe. Lo mismo los textos que el servidor arma para una respuesta (los motivos de confianza de la red de agentes): van con `tx()` y se resuelven al contestar, en el idioma de quien mira (`i18n.resolveAll`).

**Hoy** (la pantalla de inicio)
- Lo que conviene hacer hoy: pendientes que vencen, cumpleaños, intros esperando respuesta, novedades de tu gente, quién se enfría y una intro para hacer. Cada cosa se resuelve con un toque o se oculta por hoy.
- Botones para contar un encuentro, sacarle una foto a una tarjeta o nota, y anotar un pendiente.
- Aviso a la mañana con lo del día (se puede apagar en Ajustes → Avisos). Si desde ayer pasó algo para vos (alguien dijo que sí a una intro, a alguien le sirvió una, alguien contó qué hace o se sumó por tu presentación), eso va de título y lo que hay para hacer va abajo.

**Copiloto** (Claude con herramientas)
- En vez de una pregunta suelta, una conversación: "almorcé con Paula, quedé en pasarle un contador el viernes", "¿a quién estoy descuidando?", "armame una cena de 6 que no se conozcan". Claude busca en tu red las veces que haga falta (contactos, fichas, pendientes, pedidos, intros, caminos) y contesta con nombres concretos.
- **Propone, no ejecuta:** lo que cambia algo (crear o actualizar un contacto, registrar un encuentro, un pendiente, un pedido, una intro, un favor, el ritmo de alguien) aparece debajo de la respuesta como una acción con **Hacer** / **No**, o **Hacer las N** de una. Nada cambia sin tu OK, y no puede borrar nada.
- Se abre desde Hoy (el ícono de chispa), el **+**, la barra lateral o "Preguntale a tu red" en Conectar e Ideas. Si cambiás de pantalla sigue pensando y te avisa. La conversación queda guardada en el teléfono.
- Cuenta como una consulta de IA por pedido, sin importar cuántas búsquedas haga.
- **Lo que sabe:** el resumen de tu red (si tenés más de 350 contactos, las 350 personas más cercanas o relevantes, y sabe que el resto lo tiene que buscar), qué intros ya hiciste, pospusiste o descartaste (no te las vuelve a proponer, salvo que se lo pidas) y qué cruces descartaste por no tener sentido. También ve las primeras sugerencias de Conectar, con su chance, para usarlas cuando le preguntás a quién presentar (nunca con contactos privados).
- **Lo que contesta:** todo lo que escribe en el pedido, también lo que escribe antes de buscar o de proponer algo (un mensaje redactado junto con un pendiente no se pierde). Si Claude está sobrecargado o se corta la conexión, reintenta una vez solo; si se cae después de haber propuesto cosas, te deja el texto y las acciones que ya había armado.

**Pendientes**: lo que quedaste en hacer, con fecha y aviso. Se crean a mano, desde un encuentro o los detecta Claude cuando contás qué pasó ("le mando el contador el viernes").

**Red**
- **Anillos:** cercanía en anillos con nombre, rubros en sectores teñidos, vínculos curvos y tenues. El tamaño de cada persona dice cuántos grupos une (puentes), las relaciones cálidas brillan y las que se enfrían se ven escarchadas. Las intros sugeridas son líneas animadas con un **+** para presentar.
- **Grupos (redes grandes):** con más de 40 contactos el mapa arranca resumido: tu núcleo alrededor tuyo y el resto en burbujas por rubro (tamaño = gente, anillo = cuántos se enfrían, grosor = vínculos entre grupos). Marca los **huecos** (grupos que no se tocan). Tocás un grupo y se abre con sus personas más importantes y quién lo conecta con otros mundos.
- **El mundo de una persona:** sus vínculos, a qué grupos llega a un salto, qué intro conviene hacer y cuántos grupos une.
- **Grafo:** fuerzas agrupadas por rubro, arrastre, zoom con dos dedos.
- **Colorear por** rubro, temperatura o cercanía, y filtros: núcleo, puentes, se enfrían.
- **Zoom:** rueda del mouse o pellizco en el celular en los mapas y gráficos; arrastrás para moverte y con doble toque volvés a ver todo.
- **Evolución:** ▶ reproduce cómo creció la red mes a mes; los nuevos aparecen con un pulso. Pantalla completa para el mapa.
- **Números:** contactos (y nuevos del mes), % de relaciones al día, puentes y cosas para conectar. Quién cuenta como puente (gente de 2, 3 o 4+ grupos) se elige en Ajustes → Cómo sugiere la app.
- **Bandeja y resumen:** un aviso de encuentros pendientes de registrar y el resumen semanal.

**Dinámicas**
- Grupos por rubro y cuánto se cruzan entre sí.
- Huecos, grupos cerrados, puentes y grupos que crecen rápido.
- Qué tipo de intros dan fruto, por tipo y por rubro.
- Quiénes te presentan más gente (tus mejores fuentes).
- A quién le debés favores ("Devolvé la mano").
- Quiénes se enfrían.

**Conectar**
- **Pedidos abiertos:** quién lo resuelve, directo o a un salto. Con IA, además, te explica por qué.
- **Intros sugeridas:** por reglas y por Claude. Al descartar una te pregunta **¿por qué no?**: *ya se conocen* (queda el vínculo), *no tiene sentido* (aprende y sugiere menos cruces de ese tipo), *no es el momento* (vuelve en un mes) o *no me animo*. Arriba hay un campo opcional para escribir el motivo con tus palabras ("compiten por los mismos clientes", "se pelearon"): Claude lo lee al sugerir y evita cruces parecidos, también con esa persona; el copiloto lo ve en la ficha de cada uno. Los motivos escritos se ven y se borran en Ajustes → Cómo sugiere la app, y si apagaste *Compartir las notas* no se le pasan a Claude. Las intros que dan fruto también le enseñan qué funciona. Lo que propone Claude vale mientras lo que ofrecen y buscan los dos siga igual que cuando lo leyó (el análisis es semanal): si alguno cambia, por ejemplo porque contó en su ficha que ya no busca nada, esa intro deja de mostrarse con la razón de Claude y se evalúa con las reglas hasta el próximo análisis. Lo mismo en el resumen semanal.
- **Chance de que sirva:** cada sugerencia lleva una chance (alta, media o baja) y la lista se ordena por eso. Sale de un predictor que junta en una sola escala lo que se sabe del par: qué ofrece y busca cada uno, la lectura de Claude, qué tan cerca y al día los tenés, amigos en común, si viven en la misma ciudad y cómo te fue con cruces de rubros parecidos. Cada intro que hacés o descartás guarda esas señales tal como estaban (también las que se arman desde el copiloto, el conector, el bot de Discord o la red de agentes: la app se las completa la primera vez que las ve, si son de los últimos 3 días), y de lo que pasa después (dio fruto, no funcionó, no tenía sentido, alguno dijo que no) el predictor aprende qué pesa en tu red. Con pocas intros casi no se mueve de los pesos de fábrica. También anota, una vez por día, qué sugerencias te mostró en la lista de siempre (no en una filtrada por tipo): las que ves varios días y dejás pasar enseñan un poco. En Ajustes → Cómo sugiere la app ves de cuántas intros aprendió y qué señales pesan más o menos.
- **¿Aceptarán?:** al lado de la chance de que sirva, cada sugerencia dice si es probable que los dos digan que sí. Es otra cuenta: sale de cuántas veces dijo que sí cada persona cuando le preguntaste, de qué tan al día tenés el vínculo y de cuántas intros les hiciste este mes. La lista se ordena por las dos cosas juntas.
- **El momento y el cansancio:** una intro sube si lo que busca la persona se cargó o confirmó hace poco, si hay una novedad reciente de alguno, si viajás pronto a su ciudad o si lo conociste hace poco. Baja si a esa persona ya le pediste o le hiciste varias intros en los últimos 30 días (y por lo mismo, cuesta más pasar por ella en *Llegar a alguien*).
- **Aprende del valor:** una intro que trajo un cliente o una inversión, y más si anotaste un monto, enseña más que una sin valor anotado.
- **Para probar:** en Conectar, hasta dos sugerencias que hoy no llegarían al nivel elegido aparecen marcadas *Para probar*, lejos de los primeros lugares. Lo que hagas con ellas le enseña al predictor sobre cruces que, si no, nunca vería. Salen de los mejores cruces de toda la red (no solo de tus primeros contactos) y prefiere a gente con la que todavía no probaste intros, que es de lo que menos sabe. Cambian con los días y no aparecen en Hoy ni en el mapa.
- **¿Acierta?:** en Ajustes → Cómo sugiere la app, de las intros que ya tienen resultado ves cuántas dieron fruto según la chance que se les había dado (alta, media, baja) y si las de chance alta rindieron más que el resto.
- **Cómo cruza:** entiende sinónimos (uno ofrece "abogado societario", otro busca "asesoría legal"), ignora lo negado ("ya no busca socio"), cuenta cada palabra una vez por par (si alguien busca "contador" y además le interesa, no suma doble) y le baja el peso a lo que alguien busca si hace meses que no se confirma (te avisa en la sugerencia). Una misma persona no ocupa media lista: cada vez que ya apareció, su próxima sugerencia baja.
- **Lo que aprende de tus descartes:** *no tiene sentido* baja las palabras de ese cruce (la culpa se reparte entre ellas) y el cruce de rubros; una intro que se hizo y *no funcionó* también, a la mitad (pudo ser por las personas y no por el cruce); *no me animo* y *ya se conocen* no dicen nada del cruce y no bajan nada. Lo viejo pesa menos: a un año, la mitad.
- **Lo que les funciona a otros (opcional, apagado por defecto):** en Ajustes → Cómo sugiere la app podés sumarte a compartir y recibir cuentas por cruce de rubros y tipo de intro ("inversión × software: 3 de 10 dieron fruto") entre quienes usan esta instalación. Viajan solo cuentas: nunca personas, nombres ni fechas; los contactos privados no cuentan; un cruce aparece recién cuando lo aportan al menos dos personas; y solo recibe quien también aporta.
- **Confirmar la intro con un link:** en cada mensaje de la intro podés sumar un link (`/si/…`) para que la persona responda *Sí, presentame* o *Ahora no* (y deje un comentario) sin bajarse nada. La respuesta queda anotada en la intro y te llega un aviso; cuando dicen que sí los dos, te avisa que ya los podés presentar. Tu nombre para esos links se pone en Ajustes → Tu cuenta.
- **Viajes:** "Voy a Madrid del 10 al 15" → a quién de tu red ver allá (y por qué: se enfría, tiene un pedido, un pendiente…), el mensaje listo para avisar que vas, a quién presentar en persona, quién te puede abrir puertas allá, y Claude te ayuda a pensar el viaje. Hoy te avisa unos días antes.
- **Eventos:** cargás un evento y quiénes van (elegidos de tu red o pegando la lista de asistentes; los que no están se agregan como contactos). Antes: a quién buscar, qué intros hacer ahí mismo y temas para abrir conversaciones. Después: con quién hablaste (queda como encuentro) y los seguimientos con mensaje listo o pendientes para todos.
- **Pasar el contacto:** desde la intro, mandale a uno la tarjeta (vCard) del otro, sin tus notas.
- **Doble opt-in por WhatsApp:** Claude redacta los mensajes. Sin Claude, el motivo le llega a cada uno dicho para él ("Beto busca contactos en bancos, que es lo tuyo"), no en tercera persona; lo mismo en su link.
- **¿Lo mandaste?:** la app te deja el mensaje listo y abre WhatsApp, pero no se entera de si lo mandaste. Al volver, una barra chica arriba pregunta *¿Le mandaste el mensaje a Paula?*. **Sí** hace lo mismo que *Ya le escribí: registrar* (queda un encuentro de hoy, así el vínculo figura al día; se cierra el recordatorio o el seguimiento del evento) o, al agradecer, lo que hace *Ya le conté*. En una intro, tocar WhatsApp ya la marca como preguntada; **No** lo deshace (si todavía no había contestado). La **×** la cierra sin anotar nada. Si el teléfono cerró la app mientras estabas en WhatsApp, pregunta al volver a abrirla (durante 30 minutos). En la compu, donde WhatsApp abre en otra pestaña o ventana, aparece a los pocos segundos.
- **Si alguien no contesta:** desde los 2 días, Hoy ofrece **Recordarle** (un mensaje corto con su link) y no insiste por unos días; desde los 10, también **Archivar**.
- **Si alguien dijo que no:** al archivarla, un mensaje listo para quien había dicho que sí, para que no quede esperando.
- **¿Cómo les fue?:** una vez hecha la intro, lo que cada uno cuenta desde su link (le sirvió o no) se ve en *¿Cómo salieron?* y te llega un aviso; con un "sí" queda **Dio fruto** a mano, y **Preguntarles cómo les fue** les arma el mensaje con su link. Mientras no la marques vos, lo que contaron le enseña al predictor (menos que lo que marcás).
- **No me propongan más:** si alguien lo tilda en su link, vale para todas las redes de esta instalación que la tienen con el mismo teléfono o mail, como en `/no-ofrecer`.
- **Mesa óptima:** arma una cena o evento que maximiza las conexiones nuevas. Claude te dice cómo sentarlos y de qué pueden hablar.
- **¿Quién hace…?:** preguntás en lenguaje natural ("¿qué contactos tengo que sean abogados o algo afín?", "alguien de UX en Madrid") y te muestra quién **lo hace** (por rubro, rol o lo que ofrece) y quién hace **algo afín** (le interesa, lo menciona en las notas o es del mismo rubro), entendiendo sinónimos (abogado ↔ legal ↔ jurídico, contador ↔ impuestos…) y siglas (UX, SEO, CFO). También lee cómo agendaste a cada uno, para los que tenés solo con nombre y teléfono: "Juan Plomero", "Marta (abogada)", "Arq. Pérez" o "Laura - Globant" dicen a qué se dedican, y un mail de trabajo (ana@globant.com) dice la empresa. No cambia lo que cargaste, y "Pedro Herrero" con mayúscula se lee como apellido. Lo usa también la red de agentes (y cuenta como "dice qué hace" en *Tu agente hoy*). De cada uno, la data relacionada: qué hace, dónde vive, cercanía, cuándo hablaron, quién te lo presentó, favores, qué busca y a quién más de la lista conoce. Además: quién **lo busca** (con el botón para presentarlos), pedidos abiertos de eso, quién **te los puede presentar** y, si lo conocés poco, por quién pedir la intro. **Con IA**, Claude entiende mejor qué buscás, explica por qué encaja cada uno, suma a quienes seguramente conocen a alguien y propone búsquedas afines. Se abre desde Conectar o desde Buscar.
- **Llegar a alguien:** la cadena de presentaciones más cálida hasta un contacto, o hasta una descripción (por ejemplo, "alguien de iGaming en Malta"). Además del mejor camino te muestra hasta dos más que arrancan por otra persona, por si la primera no puede (pueden compartir a alguien del medio: lo que cambia es a quién le pedís). Si te conviene escribirle directo, igual te dice quién te lo puede presentar. Pedirle a alguien cuesta más si ya le debés favores y menos si las intros con esa persona dieron fruto.
- **Vigencia:** el camino tiene en cuenta qué tan al día está cada vínculo. Arrancar por alguien con quien hablaste hace poco cuesta menos que por alguien que no ves hace más de un año, aunque esa persona sea más cercana. Debajo del camino te dice cómo está tu vínculo con quien te presenta ("Con Caro: hablaron hace poco") y si lo que busca la persona o su perfil pueden estar viejos. Lo que busca alguien vence a los 3 meses (lo renueva el repaso o cambiarlo); el perfil, al año (lo renueva un encuentro o el repaso). El copiloto usa exactamente las mismas cuentas (vigencia, favores, intros que dieron fruto, cansancio): elige el mismo camino que la app y avisa cuando un dato está viejo. En la red extendida, el **Pedir intro** va por el invitado por el que sale más cálido llegar, con las mismas cuentas: qué tan cerca y al día lo tenés, lo que cuesta pedirle a él, cuán bien conoce a esa persona y si están en contacto (si te lo comparte). A otras personas solo se les muestran rangos (vigente, tibia, vieja), nunca fechas.

**Ideas**
- Tus ideas, con lo que les falta y quién de la red lo cubre.
- **Ver en el mapa:** resalta en los anillos o en el grafo a quiénes suman a la idea, con la cadena de intros más cálida desde vos hasta cada uno y un botón para pedir la intro.
- Ideas que salen de cruzar a tu gente, propuestas por Claude.
- Perfiles que le faltan a tu red.

**Ficha de contacto**
- Rubros múltiples con su rol, cercanía, qué ofrece, qué busca ahora y qué le interesa.
- **Un rubro, un nombre:** el mismo rubro escrito distinto cuenta como uno solo en el mapa, los grupos, los filtros y Dinámicas. Sin tildes ni mayúsculas ya se juntan solos ("musica", "Música" y "MÚSICA" se ven como "Música": la forma mejor escrita). Lo demás (plurales, errores de tipeo, otro idioma, el oficio y su rubro, sinónimos claros: "Músico", "Music", "Abogado" y "Abogacía") lo decide Claude, solo cuando aparece un nombre que todavía no vio, y sin juntar rubros vecinos (Marketing y Ventas siguen separados). No cambia lo que guardaste: la app muestra y agrupa con el nombre elegido; lo que escribas de nuevo se guarda con el nombre que ya tenías.
- **¿Es lo mismo que…?:** al cargar o editar a alguien, si escribís un rubro que nunca usaste y Claude ve que es uno tuyo escrito de otra forma ("Musicista" y "Música"), lo avisa abajo del campo con un botón para usar el tuyo. Si es un rubro nuevo de verdad, no dice nada.
- **Grupos más amplios:** Claude propone juntar rubros distintos del mismo mundo en uno más amplio (Música, Pintura y Fotografía → Arte; Abogacía y Contabilidad → Servicios profesionales). Aparece en el mapa y en Dinámicas, con el porqué. Al aceptar (se puede cambiar el nombre y dejar rubros afuera), el amplio pasa a ser el rubro principal de quienes tenían esos de principal y el de antes queda segundo, con su rol: no se pierde nada, y *Deshacer* lo deja como estaba. *Ahora no* la saca para siempre. La cruz del aviso del mapa lo cierra ahí (las ideas siguen en Dinámicas); solo una familia nueva lo vuelve a mostrar.
- **Sugerencias al escribir el rubro:** mientras escribís aparecen los rubros que ya usás (con cuánta gente tiene cada uno) y unos genéricos (Tecnología, Salud, Gastronomía, Música…), sin importar tildes ("musi" → Música). Se eligen con el dedo o con las flechas y Enter.
- **Medios de contacto:** varios teléfonos, WhatsApp, emails, Instagram, LinkedIn, Telegram, X, web u otros. Botones para escribir, llamar o copiar.
- **Ciudad y país:** en el formulario (con sugerencias de lo que ya cargaste; al elegir una ciudad conocida se completa el país). Se ven en la ficha y en Buscar (filtro por lugar). Se pueden cambiar en lote, se importan de vCard y CSV, y Claude los toma de lo que contás. En Dinámicas, *Dónde está tu red*; el mapa se colorea por país; la mesa óptima filtra por ciudad. Para un pedido se prioriza a quien está en la misma ciudad.
- **Ritmo:** cada cuánto querés hablar con esa persona. Sale de su cercanía (los días de cada nivel se ajustan en Ajustes → Cómo sugiere la app) o se elige en la ficha con un toque: cada semana, cada mes, cada 3 meses… Si ya tenés varios encuentros registrados, te muestra cada cuánto se hablan de verdad y te ofrece usar eso. **No avisarme** saca a alguien de "se enfría" sin tocar su cercanía. También en lote desde Buscar → Elegir varios → Ritmo.
- **Cumpleaños** (con o sin año) y **listas** propias (por ejemplo, "cena" o "inversores") para filtrar en la búsqueda y en la mesa óptima.
- **Excusa para escribir:** para los que se enfrían, un mensaje listo (cumpleaños, algo que busca y alguien de tu red que lo ayuda, o un pendiente). Con IA, lo redacta Claude.
- Quién te lo presentó y a quién te presentó.
- Balance de favores e historial.
- **Brief con IA** antes de verlo. Si conectaste el calendario, ~30 minutos antes de una reunión con alguien de tu red te llega un aviso que abre el brief, y en Hoy ves las reuniones del día.
- **Recordatorios en la ficha:** "escribirle a Paula el 15 por la mudanza", con hora opcional (te llega un aviso a esa hora). El día que toca, en Hoy tenés el botón para escribirle con el motivo, y registrarlo cierra el recordatorio. Cualquier pendiente también puede llevar hora.
- **Árbol de presentaciones:** quién te presentó a quién, quién te abrió más puertas (Dinámicas y #/arbol) y, en cada ficha, a cuántos conociste a través de esa persona.
- **Quién te lo presentó:** al cargarlo (en el formulario o contando un encuentro), esas dos personas quedan vinculadas en la red automáticamente.
- **Edición rápida:** tocá qué ofrece, qué busca, qué le interesa o las notas y se editan ahí mismo.
- **Papelera:** borrar un contacto se puede deshacer; queda 30 días en Ajustes → Tus datos → Papelera con sus vínculos e intros. **Recuperar todos** los devuelve de una vez.
- **Elegir varios** en Buscar: agregar a una lista, cambiar la cercanía, marcar como privados o borrar.

**Intros paso a paso**
- Doble opt-in con estado: le preguntaste a A, A dijo que sí, le preguntaste a B… La app te recuerda si alguno no contesta, y si alguno dice que no, la archivás.
- Cuando una intro da fruto, anotás qué generó (cliente, trabajo, socio, inversión…) y un monto opcional. En Dinámicas ves el valor total de tus intros.

**Seguimiento de intros**
- A las 2-3 semanas de una intro, la app (y una notificación) te pregunta si dio fruto. Un toque para marcarlo, o "todavía no" para que vuelva a preguntar más adelante.

**Carga de datos**
- **Atajo de Siri:** "Oye Siri, anotá en Red…" manda lo que dictás a la bandeja (Ajustes → Atajos y conexiones tiene el paso a paso y el token).
- **Compartir desde cualquier app (iPhone):** un Atajo en la hoja de compartir manda chats, mails o links a la bandeja (Ajustes → Atajos y conexiones tiene el paso a paso).
- **Mail reenviado:** con un servicio de mail entrante (Postmark, SendGrid, Mailgun o Cloudflare) apuntado a `/api/hook/email?token=…`, cada mail cae en la bandeja.
- **Gmail u Outlook:** conectás tu cuenta (Ajustes → Atajos y conexiones) y Red anota sola con quién te escribís: una fila por contacto y por mes, con la fecha del último mail y cuántos fueron. Así la vigencia de cada vínculo se mantiene al día sin registrar cada charla. Lee solo de quién es cada mail, para quién y la fecha; nunca el asunto ni el texto (el permiso que pide no lo permite). Los mails a más de 10 personas no cuentan. Se actualiza cada 6 horas o con **Leer ahora**. Al desconectar se borra el permiso guardado y queda lo ya anotado. Ver *Gmail y Outlook* más abajo.
- **Discord:** un bot para tu comunidad: los miembros cargan qué ofrecen y qué buscan, y el bot los presenta con doble opt-in por privado. Ver *Discord* más abajo.
- **Foto:** una tarjeta personal, una nota a mano o una captura; Claude arma el contacto, los pendientes y lo demás para que lo revises.
- **Novedades de vida:** cambios de trabajo, mudanzas, hijos… Claude las detecta en lo que contás y te las propone como excusa para escribir.
- **Link para pedidos:** un link público para que cualquiera te pida una intro; el pedido cae en Conectar (Ajustes → Atajos y conexiones).
- **Importar:** archivos vCard (.vcf) o CSV de Google Contacts, iCloud, Outlook o LinkedIn, y en Android la agenda del teléfono. Elegís a quién traer: con más de 25 contactos arrancan todos sin marcar (con 25 o menos, o lo que elegiste en el teléfono, van marcados). Arriba los que parecen gente de verdad (favoritos, con cumpleaños, notas o más de un dato), al fondo lo que parece un servicio o un número suelto; **Marcar sugeridos** marca a los primeros, el buscador filtra por nombre, empresa, cargo, ciudad, mail, teléfono o año de conexión, **Marcar los que se ven** / **Desmarcar los que se ven** marcan de una lo que buscaste ("globant", "abogada", "2024"), y la cuenta y el botón de importar quedan a mano mientras recorrés la lista. Los posibles repetidos quedan destildados; si marcás a uno que ya está en tu red, no se duplica: se completa su ficha con lo que le falta (otro medio de contacto, empresa, rubro si no tenía, desde cuándo se conocen) sin pisar nada tuyo, y **Completar los que ya tenés** los marca a todos. Los archivos se leen en UTF-8 o, si no lo son, en Windows-1252 (Outlook y Excel).
- **LinkedIn:** Configuración → Privacidad de datos → Obtener una copia de tus datos → *Contactos*. LinkedIn manda por mail un .zip: se sube tal cual (la app toma el *Connections.csv* de adentro y deja los mensajes y demás) o se sube el *Connections.csv* solo. Los nombres quedan sin títulos, emojis ni pronombres ("Juan Pérez, MBA 🚀" → Juan Pérez), "lo conociste" es la fecha en que se conectaron y quedan en la lista *linkedin*. El rubro se arma como en cualquier importación (ver *Rubros al importar*). Se reconoce a quien ya tenés por su perfil de LinkedIn aunque el link esté escrito distinto, y dos conexiones que se llaman igual con perfiles distintos son dos personas.
- **Rubros al importar** (Google, iPhone, Outlook, LinkedIn): la empresa queda como empresa, no como rubro (si no, una agenda grande serían cientos de "rubros" con nombres de empresas, y 30.000 conexiones de LinkedIn, miles), y el cargo como rol. El rubro sale del cargo; si no dice nada, del área (el "Ventas" de "Acme;Ventas" en un vCard, o la columna de departamento), y si tampoco, de la empresa ("Bodega Sur" → Gastronomía). Va a uno de tus rubros cuando es *el mismo*: "Lawyer" o "Abogada" → tu *Abogacía*, "Software Engineer" → tu *Desarrollo de software*, "RRHH" = *Recursos humanos*. Una especialidad tuya no se traga al rubro entero: si solo tenés *Derecho marítimo*, una abogada va a *Legal* (salvo que su cargo diga derecho marítimo), y *Fintech* no es *Finanzas* ni *Psicología* es *Salud*. Un rubro que en realidad es el nombre de una empresa (de importaciones viejas) no se repite. Si no se puede saber ("Founder" en "Acme") queda sin rubro, con su cargo, y el etiquetado de Claude le pone sus sectores para encontrarlo; los rubros escritos distinto los sigue juntando Claude como siempre.
- **Redes grandes:** se manda de a 500 por pedido (el servidor rechaza entero un pedido de más de 2.000 en vez de cortarlo callado), con el avance en el botón. Cada lote se reintenta solo, y si una respuesta se pierde, lo que ya había entrado no se duplica. Si igual se corta, lo importado sale de la lista y lo que falta sigue marcado para seguir.
- **Borrar contactos importados:** en Ajustes → Tus datos, todos los importados (o, si importaste más de una vez, los de un día). Los que cargaste a mano, por voz o con tu QR no se tocan. Hay que escribir BORRAR para confirmar; van a la papelera con un **Deshacer** a mano, y en la papelera **Recuperar todos** los devuelve de una vez.
- **Duplicados:** detecta contactos con el mismo nombre, teléfono o email y los une, con su historial completo. También los de **nombre parecido** ("Juan Pérez" y "Juan M. Pérez", "Pancho" y "Francisco", un error de tipeo), con el % de certeza; Martín y Martina no cuentan como la misma persona.
- **Backups:** uno automático por semana (se guardan los últimos 8, comprimidos, y por mail si configurás SMTP), uno manual cuando quieras, y **restaurar** desde un backup guardado o un archivo. Antes de restaurar se guarda una copia de lo actual.
- **Face ID:** entrá con Face ID o huella (passkeys) en vez de la contraseña (Ajustes → Tu cuenta).
- **Contacto por voz:** "Conocí a Juan Pérez en el cumple de Ana, es abogado societario, arma sociedades para startups, vive en Palermo, su WhatsApp es…". Lo dictás (o escribís) y Claude arma la ficha y la **guarda sola**: nombre, rubro y rol, qué ofrece, qué busca, qué le interesa, ciudad y país, teléfono, WhatsApp, mail y redes (entiende números dichos en palabras y "juan arroba gmail punto com"), cumpleaños, cercanía, quién te lo presentó (y los vincula) y dónde se conocieron. Te abre la ficha con un **Deshacer** por si algo salió mal. Si ya lo tenías cargado, te pregunta si sumar los datos (sin pisar nada) o crear otra persona. Está en Hoy (**Contacto**), en el **+** y en el formulario de contacto nuevo, y como acceso directo de la app instalada.
- **Registrar encuentro:** dictás, escribís o pegás un chat. Claude lo convierte en contactos, vínculos, pedidos, favores e ideas, y lo revisás antes de guardar. A mano: cuándo (Hoy, Ayer o una fecha), con quién y qué quedó pendiente, con fechas rápidas (Mañana, El viernes, En una semana) para que quede con aviso.
- **Tu QR:** cuando conocés a alguien en persona, le mostrás tu QR (en el **+** → *Mi QR*, en el acceso directo de la app instalada o en un evento del día → *Mostrar mi QR*). Lo escanea con la cámara y en su teléfono deja nombre, WhatsApp o mail, a qué se dedica, dónde y qué busca (y, si quiere, en qué puede ayudar, ciudad y LinkedIn). Queda en tu red como *Conocido*, con su ficha contada por ella y un encuentro de hoy; si estás en un evento (de hoy, ayer o mañana; elegís cuál o *Sin evento*), queda entre los que fueron y con quienes hablaste, así el evento te arma el seguimiento. Mientras el QR está abierto ves quién te dejó sus datos, te llega un aviso y Hoy te los muestra para subirles la cercanía. Si ya la tenías (mismo teléfono o mail), no se crea otra ni se cambia nada: lo que contó espera tu OK, como con *Reclamá tu ficha*, porque cualquiera que sepa un teléfono podría hacerse pasar. El link es aparte del de pedidos: en Ajustes → Atajos y conexiones lo generás de nuevo (el anterior deja de andar) o lo apagás. Tope de 10 envíos por hora por conexión y 80 contactos nuevos por día. El QR se dibuja en el teléfono, sin servicios de afuera, y anda sin conexión.
- **Que lo cuente la persona:** desde la ficha, *Que {nombre} complete su ficha* le manda un link para que cuente ella misma qué hace y qué busca. Ver *Reclamá tu ficha* más abajo.
- **Repaso semanal:** 5 minutos para confirmar qué sigue buscando tu gente ("¿Paula sigue buscando socio?"), así las sugerencias no se basan en datos viejos.
- **Cerrar el círculo:** cuando una intro da fruto, Hoy te propone contarle y agradecerle a quien te presentó a esa persona.
- **Pedidos sin novedad:** un pedido abierto hace más de 2 semanas aparece en Hoy para preguntar si sigue en pie (con el mensaje listo) o cerrarlo.
- **Completar perfiles:** una vez por día, Hoy te pregunta a qué se dedica y qué busca alguien con el perfil vacío. Lo dictás y Claude lo ordena.
- **Devolvé la mano:** en Hoy aparece quién te hizo un favor que todavía no devolviste, y si busca algo, quién de tu red lo puede ayudar.
- **Calendario:** cada 30 minutos revisa las reuniones que terminaron y te pregunta cómo fueron.
- **Compartir desde WhatsApp (Android):** Exportar chat → Red. El chat cae en la bandeja.

**Resumen semanal:** los lunes a las 9 (hora local), con notificación push. También avisa los cumpleaños del día. Arranca por lo que pasó para vos en la semana (quién dijo que sí, qué intro sirvió o dio fruto, quién contó qué hace, quién se sumó, lo que hizo tu agente) y después sigue con lo que conviene hacer.

**Que vuelvan**
- **Avisos por mail:** casi todo lo que te trae de vuelta es un aviso del teléfono, y eso le llega solo a quien instaló la app y lo activó. Si ningún dispositivo tuyo recibe avisos, el resumen del lunes y lo que pasó para vos (alguien contestó una intro, contó cómo le fue, completó su ficha, te pidió algo por tu link o por la red extendida) te llega por mail, con el link para abrir Red. Como mucho 4 por día. Lo que es para hacer (pendientes, reuniones, cumpleaños) no va por mail. Se apaga en Ajustes → Avisos o desde el link que trae cada mail (abre una página con un botón: abrir el link solo no apaga nada). Hace falta que el servidor mande mails (`SMTP_URL`) y sepa su dirección (`APP_ORIGIN` o la última con la que entraste). A quien administra le llega a `BACKUP_EMAIL` o, si no está, al primero de sus mails en Ajustes; a cada invitado, al mail de su cuenta. Viene prendido.
- **Volvé:** a quien hace 14 días que no entra le llega un mensaje (aviso y mail) con lo que pasó mientras no estaba y lo que lo espera: quién dijo que sí, intros listas para presentar, cercanos que se enfrían, cumpleaños de la semana, pendientes y pedidos abiertos. Sale de lo que ya está guardado, sin IA. Uno a los 14 días y otro a los 45; después, nada hasta que vuelva. Si no hay nada concreto para decirle, no se manda.
- **Resolver desde el aviso:** en Android y en la compu, tres avisos traen botones que resuelven sin abrir la app. *¿Cómo salió la intro?*: **Dio fruto** / **Todavía no** (vuelve a preguntar en dos semanas); llega uno por intro, hasta 3. Un pendiente con hora: **Hecho** / **Mañana**. *¿Cómo te fue?* después de una reunión con alguien de tu red: **Nos vimos** (queda el encuentro con el título de la reunión; el detalle se suma después) / **No fue**. Cada botón usa un link firmado que vence a los 14 días y sirve solo para esa cosa. En iPhone los avisos no muestran botones: tocarlos abre Red como siempre.
- **¿Vuelven?** (solo quien administra, en Administración → Usuarios): cuántos entraron esta semana y en los últimos 30 días, cuántos volvieron en su semana 1 (días 1 a 7 desde que crearon la cuenta) y en su semana 4 (días 22 a 28), en qué paso de la guía quedó cada uno (traer la agenda, completar a 3 cercanos, contar un encuentro) y si le llegan avisos (en un dispositivo, por mail o de ninguna forma). Son solo cuentas. De cada cuenta se guarda en qué semanas entró, desde esta versión: de las cuentas anteriores se cuenta solo lo que se sabe por su última visita. De quien no te muestra su red no se sabe el paso de la guía. Resolver algo desde un aviso cuenta como haber entrado.
- **Conectados por MCP** (solo quien administra, en Administración → Usuarios, debajo de *¿Vuelven?*): cuántos tienen Red conectada a Claude u otra app por MCP (vos incluido), cuántos la usaron esta semana y cuántas veces se llamaron herramientas. Abajo, quién: la app desde la que se conecta (la que se presenta al conectarse: Claude, Claude Code, Cursor…), cuándo la usó por última vez y cuántos usos lleva. Cuenta los tokens de Claude (MCP) de cada red; los usos se cuentan desde esta versión, y quien revoca su token deja de aparecer. No muestra qué pidió ni qué cambió.

**Elegir personas:** en todos los lugares donde elegís a alguien (a quién conoce, quién te lo presentó, de quién es un pedido o una idea, con quién es un pendiente, quiénes van sí o sí a la mesa) se busca escribiendo nombre, rubro, ciudad o lista, con flechas y Enter en la compu. Arranca con sugeridos: para "a quién conoce", la gente con la que estuvo en encuentros, quien se lo presentó, los de su rubro y su ciudad. No ofrece a quien ya conoce ni a la persona misma, deja elegir varios de una vez y sumar a alguien nuevo sin salir.

**En la compu:** barra lateral con las secciones, **Agregar**, Buscar y Ajustes; el contenido usa el ancho de la pantalla y los paneles se abren centrados, no pegados abajo.

**App instalable y sin conexión**
- Se instala como app (Android, iPhone, escritorio), con accesos directos para registrar un encuentro o buscar.
- Sin señal, abre con los últimos datos y guarda lo que cargues; lo sincroniza solo cuando vuelve la conexión. Los chats que compartas sin conexión quedan esperando para procesarse.
- Tema claro u oscuro (automático o a elección en Ajustes → Tu cuenta).
- **Versión nueva:** si se publica una actualización mientras tenés la app abierta, aparece un aviso chico arriba (*Hay una versión nueva de Red*) con el botón **Actualizar**. Se fija en cada consulta al servidor, al volver a la app y cada 15 minutos.

**Invitados y red extendida**
- **Invitar:** desde la ficha de un contacto (o desde Ajustes → Atajos y conexiones → Administración) creás un link de invitación, de un solo uso y que vence en 7 días. Quien lo abre lee el aviso de qué vas a ver de su red, lo acepta y crea su cuenta con mail y contraseña.
- **Su ficha en tu red:** quien acepta queda atado a la ficha desde la que lo invitaste. Si lo invitaste desde Administración, al crear el link (o después, en *Ficha*, mientras no se use) elegís si ya lo tenías cargado; si no, se crea una ficha nueva. Y si alguien que ya usa Red quedó con una ficha nueva, en *Opciones* lo atás a la que ya tenías: por defecto se unen las dos (pasan encuentros, vínculos e intros), o la nueva queda como un contacto más. Una ficha no puede ser de dos personas que usan Red.
- **Cómo te ven tus invitados:** al aceptar, en la red del invitado se crea una ficha tuya, marcada como quien lo invitó. Siempre lleva tu nombre (sin nombre no se puede invitar), así entiende que sos vos. En Administración elegís si además compartís mail, teléfono, rubro, empresa y ciudad; lo que dejes vacío no se comparte. Si lo cambiás, se completa en las fichas que ya tienen sin pisar lo que cada uno haya cambiado.
- **La gente que marcaste que conoce:** al entrar, el invitado ve en Hoy a quiénes marcaste vos en tu red que conoce (a mano en su ficha, confirmado en el grafo, una intro que hiciste, "te lo presentó" o el copiloto con tu OK; no los vínculos que salen solos de un encuentro o un grupo de WhatsApp) y elige a quiénes sumar a su red. Solo viajan los nombres: ni teléfonos, ni mails, ni notas; nunca tus privados ni quien pidió no ser ofrecido, ni a quien ya tiene. La ficha nueva queda vinculada a la tuya en su red. Si después marcás a alguien más, se le sugiere; lo que agregó o descartó no se le vuelve a preguntar. **A quiénes sumó lo ves vos:** te llega un aviso, aparece en Hoy hasta que lo mirás, y en *Ver su red* figura cuántos le sugeriste y a quiénes sumó. Esas personas quedan como «en común» aunque su ficha nueva no tenga teléfono ni mail, así no terminás pidiendo una intro a alguien que ya conocés. Al invitado se le avisa antes de sumar.
- **Y al revés:** al aceptar, en la red del invitado se crea una ficha para quien lo invitó. Si ya la tenía (por ejemplo, la importó de su agenda), en Ajustes → Tu cuenta la ata a esa: se unen las dos o la nueva queda como un contacto más. Si parece haber otra ficha con el mismo nombre, se lo avisa. Esa ficha nunca cuenta como su red: quien administra no se ve a sí mismo en la red extendida.
- **Cada invitado tiene su Red aparte:** sus contactos, notas, pendientes, backups y notificaciones son suyos. No ve tus contactos ni los de otros invitados.
- **Queda como Cercano:** al aceptar, esa persona pasa a Cercano en tu red (si ya era Íntimo, sigue igual) y vos sos su primer contacto.
- **Red extendida** (Red → *Red extendida*, o Resumen): un mapa con vos en el centro, tus invitados alrededor y la gente de cada uno afuera; los que ya están en tu red van rellenos y los que conocen dos invitados, más grandes. Tocás a un invitado y ves cuánta gente te abre; *Ver su red* muestra sus grupos (con los huecos de tu red), quiénes cubren algo que hoy buscás y a quién conocen los dos.
- **Buscar en redes extendidas:** escribís un rubro, rol, empresa o ciudad y busca en las redes de todos tus invitados. Sin escribir nada arranca con **Interesantes**: quién calza con un pedido abierto, con una idea o con lo que busca alguien cercano, quién cubre un rubro que no tenés y a quién conocen dos o más. Cada resultado dice por quién llegás y tiene **Pedir intro**. ¿Quién hace…? y la ficha de cada contacto también miran esas redes. La búsqueda entiende sinónimos ("abogado" encuentra "Legal" y "Abogacía") e ignora lo negado ("ya no hace contabilidad"); para un pedido tiene que coincidir lo que la persona hace: la ciudad sola no alcanza (buscar solo "Madrid" sí lista a la gente de Madrid). Un rubro equivalente al tuyo no cuenta como hueco: además de los sinónimos conocidos ("Abogacía" y "Legal"), Claude cruza los rubros de las redes de tus invitados con los tuyos ("sommelier" en su red y tu "Enología" son lo mismo), solo cuando aparece uno nuevo de un lado o del otro. Con eso, *Huecos de tu red* y *Sus grupos* (que se ven con tus nombres) marcan solo lo que de verdad no tenés, y buscar con tu palabra encuentra su rubro escrito distinto. Lo que cada invitado juntó en su propia Red (por ejemplo, "abogado" en "Legal") ya viaja con su nombre canónico. Si dos invitados conocen a la misma persona se junta en una sola, por teléfono o mail o, si no hay, por un nombre completo muy parecido con la misma empresa o ciudad.
- **Pedir intro desde la app:** con un invitado de esta instalación, *Pedírselo en Red* le manda el pedido (con el para qué) y le aparece en Hoy con a quién te referís, aunque no te comparta nombres. Si dice que sí, la intro queda en su Conectar con el link de siempre para que la persona decida. En el resultado ves en qué está (falta que conteste, aceptó, te presentó a…) y el nombre recién cuando la intro se hace. Si no contesta en 14 días, o la persona no contesta en 21, vence. Sigue estando *Mejor por WhatsApp*.
- **¿Es la misma persona?:** quién ya está en tu red se cruza en el servidor por teléfono o mail y, si no hay, por el nombre (acentos, orden, apodos, segundo nombre, errores de tipeo), con un **% de certeza**; la misma empresa, ciudad o rubro suman. Desde 88% cuenta como «ya está en tu red» (con el % a la vista y un **No es** para corregir). Entre 60% y 88%, y solo si ese invitado te muestra los nombres, aparece **Puede que ya la conozcas: se parece a…** con **Es la misma** / **No es** antes de pedir la intro; lo que contestás queda guardado. Hay un filtro *Puede que ya conozcas* en la búsqueda. Un nombre idéntico solo llega a 90%: dos personas pueden llamarse igual.
- **Qué ves de su red:** de cada contacto, empresa, rubro, rol, qué ofrece, ciudad y cuán bien lo conoce. Nunca teléfonos, mails, notas, encuentros ni los contactos que marque como privados.
- **Sin nombres:** los nombres de los contactos de un invitado no se comparten. Ves "abogada laboral · Rosario · vía Laura" y *Pedir intro* se lo pide en la app (a tu invitado le llega quién es) o arma el mensaje describiendo a la persona. Cada invitado puede mostrarte los nombres desde Ajustes → Tu cuenta (apagado por defecto, también para quien ya tenía cuenta); no se prende desde Administración, y los otros invitados nunca los ven. En Administración figura quién los comparte.
- **Administración** (Ajustes → Atajos y conexiones → Administración, solo vos): quién usa Red, cuántos contactos tiene, cuándo aceptó el aviso y cuánta IA usó; pausar el acceso, cambiar su tope de IA o borrar su cuenta; anular invitaciones; habilitar que los invitados vean las redes de los demás (apagado por defecto; al prenderlo se les avisa); tope de consultas a Claude por invitado y por mes (300 por defecto), y el gasto estimado del mes por función.
- **Si está en contacto (vigencia):** además, el invitado te puede mostrar en rangos si habló con cada contacto hace poco, hace meses o hace más de un año (sale de sus encuentros; nunca fechas ni lo que hablaron). Así la red extendida sabe por quién conviene pedir la intro y te lo dice en cada resultado ("Vía Laura · cercano · hablaron hace poco"). Viene prendido para quien entra con el aviso actual (versión 2 en adelante) y se apaga en Ajustes → Tu cuenta. A quien entró con el aviso anterior se le pregunta una vez al abrir Red; sin su sí no se comparte. Solo lo ve quien administra, nunca los otros invitados. En Administración figura quién lo comparte.
- **Si olvidó su contraseña:** en la pantalla de entrada, *Olvidé mi contraseña* le pide el mail. Si el servidor manda mails (`SMTP_URL`, y `APP_ORIGIN` o la dirección con la que entraste vos), le llega un link de un solo uso que vence en una hora. Si no, te llega un aviso a vos: en Administración → su cuenta, *Crear link para que elija una nueva* te da un link de un solo uso (24 horas) para mandarle por WhatsApp. En los dos casos elige la contraseña esa persona (vos nunca la ves), se cierran sus sesiones abiertas y su red queda como estaba. Hay un solo link vivo por cuenta, y la respuesta es la misma exista o no una cuenta con ese mail.
- **Su cuenta:** cada invitado ve en Ajustes → Tu cuenta qué se comparte de su red y puede borrar su cuenta. Sus datos completos solo los baja esa persona (Backups).

## IA (Claude)
- **Etiquetado automático:** cada vez que guardás un contacto, Claude normaliza qué ofrece, qué busca, qué le interesa y su sector, con términos canónicos. Así "capital" y "fondos" coinciden, y también "busca local" con "tiene planta baja comercial". Con esas etiquetas trabaja también el matching local.
- **Matchmaker semanal:** propone intros, ideas y huecos de la red. Se guarda en cache y se puede refrescar con "Pensar con IA".
- **Lo que aprendí de vos** (Resumen): qué palabras pesan menos o más al sugerir intros, de dónde salió, y la opción de olvidarlo.
- **Privacidad:** un contacto marcado como **privado** nunca se comparte con Claude (ni sus encuentros ni sus pedidos); y en Ajustes → IA y privacidad podés dejar de mandar tus notas.
- **Gasto:** cada llamada a Claude queda registrada (quién, para qué, cuántos tokens) y se ve en Ajustes → Atajos y conexiones → Administración → Privacidad y uso, con el costo por función, el costo por uso y, para el copiloto, cuántas acciones propuso y cuántas confirmaste.
- **Presupuesto del mes:** un monto en dólares para toda la instalación (lo tuyo y lo de tus invitados). Si no elegís nada son US$ 30 (se cambia con `AI_BUDGET_DEFAULT`); dejarlo vacío lo saca. Al 80 % te llega un aviso; al 100 % se pausan las tareas automáticas (etiquetado, matchmaker, resumen) y la IA de los invitados hasta el mes siguiente. Lo que pedís vos sigue, salvo que marques "cortar también lo que pido yo". Es una estimación con precios de lista: para un corte exacto, poné además un límite de gasto en la consola de Anthropic.
- **Topes por invitado:** en consultas por mes (300 por defecto) y en dólares por mes (5 por defecto); corta lo que llegue primero. Un pedido al copiloto cuenta como una consulta, por más búsquedas que haga.
- **Para gastar menos:**
  - El contexto de la red va en cache, y en el copiloto también la conversación: cada vuelta lee lo anterior de cache en vez de pagarlo de nuevo.
  - Lo automático que no apura (etiquetar contactos, el matchmaker de la semana) se pide **por lotes**, a mitad de precio: las etiquetas llegan en unos minutos y el matchmaker se prepara el domingo para el resumen del lunes. Si la cuenta no soporta lotes, sigue con pedidos directos.
  - Las tareas simples usan un modelo más barato, y el copiloto también para consultas cortas del tipo "¿qué pendientes tengo?" (se apaga en Administración). Redactar un brief o un mensaje corre con esfuerzo bajo.
  - Lo que no cambió no se vuelve a pedir: un brief se guarda hasta una semana y una excusa para escribir hasta tres días, y se rehacen antes si cambia la ficha, hay un encuentro nuevo o cambia la gente relacionada. El matchmaker semanal no corre si la red no cambió, y a un invitado que hace dos semanas que no entra no se le arma el resumen.
- **Cómo escribís:** cuando cambiás un mensaje que te dejó listo la app o Claude (retomar contacto, pedir una intro, agradecer) y lo mandás o tocás *Ya le escribí*, el par *borrador → lo que mandaste* queda como ejemplo de tu estilo. Claude ve los últimos 6 al redactar esos mensajes y cuando el copiloto te escribe uno, para imitar largo, saludo, tono, emojis y despedida (no el contenido). Se guardan sin nombres, links, teléfonos ni mails (quedan `[nombre]`, `[link]`…), los últimos 12, y nunca de un contacto privado. Un mensaje mandado tal cual no cuenta. En Ajustes → IA y privacidad, *Aprender cómo escribís* (prendido) muestra cuántos hay, *Ver ejemplos* y *Olvidar mi estilo*; apagarlo también los borra.
- **Contexto "Sobre vos"** (en Ajustes → IA y privacidad): le dice a Claude qué buscás vos, para que priorice mejor.

## Red PRO: la red de agentes

Todo lo de arriba es Red LITE y funciona igual con PRO prendido o apagado. PRO es un interruptor (Ajustes → Atajos y conexiones → Administración → Privacidad y uso → Versión), prendido por defecto (quien administra lo puede apagar), que suma una sola cosa: una red donde el agente de cada persona les pregunta a los agentes de su gente de confianza si llegan a alguien. Un GPS de personas. No usa IA.

**Cómo es un pedido**
1. En *Red de agentes* escribís a quién necesitás llegar ("alguien que haya abierto operación en México").
2. Tu agente les pregunta a los agentes de tu gente: quien administra habla con sus invitados (y al revés), y cada uno con las otras redes que conectó. Si alguien no tiene a nadie y lo permite, pasa el pedido un salto más, respondiendo por vos. Dos saltos como máximo.
3. Te vuelven caminos del tipo "por Ana" o "por Luis y un contacto suyo", ordenados por cuánto confía tu agente en quien te conecta, con el motivo. Cada salto de más descuenta lo mismo (lo que el del medio piensa de quien presenta es suyo y no se usa), así un camino directo le gana a uno de dos saltos parecido. Nunca quién es la persona.
4. Elegís un camino (los caminos duran 14 días; después dejan de estar disponibles). Se pide de a uno por búsqueda, y lo podés **retirar** mientras la otra persona no haya dicho que sí: nadie queda mal y podés pedir por otro. Quien presenta tiene 48 horas, contadas desde que le llega (en un camino de dos saltos, desde que quien responde por vos da su OK): ve quiénes de su red encajan, elige a quién y la intro queda armada en su Conectar, con el mensaje y el link de siempre.
5. El tercero decide por sí mismo desde ese link. Recién cuando dice que sí se revela su nombre. Si en 21 días no contesta, el pedido se da por vencido sin que nadie quede mal (y si contesta que sí más tarde y la intro se hace, cuenta igual).
6. Después, quien buscó y la persona presentada dicen si sirvió. Eso es lo que hace que el mapa aprenda.

**Decidir con un toque**
- Todo lo que te toca decidir (decir que hay un camino, responder por alguien, presentar) te llega como aviso con dos botones: *Hay camino* / *Ahora no*, *Responder por Ana* / *Prefiero no*, *Presentar a Lucía* / *No encaja*. Se decide ahí mismo, sin abrir la app.
- Tocar el aviso (o el teléfono que no muestra botones, como el iPhone) abre `/ok/…`: una página con el pedido, a quién de tu red encaja (solo lo ves vos) y los botones. Funciona sin haber entrado a la app, así que el link también sirve si te lo mandás por WhatsApp.
- Al aceptar presentar, la página te deja el mensaje listo para la persona, con su link para que diga que sí o que no, y el botón *Mandar por WhatsApp* si tenés su número.
- Si no tenés los avisos activados y el servidor manda mails (`SMTP_URL`), el link te llega por mail. La dirección de la app sale de `APP_ORIGIN` o, si no está, de la última con la que alguien entró.
- El link lo firma el servidor: dice quién decide, qué pedido, qué decisión y hasta cuándo sirve (14 días). Si alguien lo cambia, la firma no da. Sirve una sola vez: lo ya contestado muestra *Ya está decidido*.

**Comunidad**
- Para una cohorte, una asociación o un grupo de fundadores: en Administración → Usuarios → *Comunidad*, quien organiza crea un solo link con un nombre, un cupo de lugares (hasta 500) y cuántos días sirve (hasta 90). Lo manda al grupo y cada uno crea su cuenta desde ahí. Crear la comunidad prende PRO.
- Los agentes de todos los que se sumaron se hablan entre sí desde el primer minuto (y con el de quien organiza). Quienes invitaste uno a uno siguen como siempre.
- **Quien organiza ve tu red, sin nombres, y lo podés apagar:** como con una invitación personal, quien organiza ve de cada contacto la empresa, el rubro, qué ofrece, la ciudad y la cercanía (nunca nombres, teléfonos, mails, notas ni privados), para poder pedirte intros. A diferencia de la invitación personal, cada miembro lo apaga cuando quiere en Ajustes → Tu cuenta → *Dejar de mostrarle mi red*: desde ahí quien organiza no ve nada (ni cuántos contactos tiene; en Administración figura "dejó de mostrarte su red") hasta que lo vuelve a prender (le llega un aviso). La página del link lo explica antes de crear la cuenta.
- **Entre miembros nadie ve la red de nadie:** alguien de la comunidad no ve redes de nadie aunque esté prendido *otros invitados ven tu red*. Lo único que viaja son pedidos y "hay un camino". Cada uno arranca en *Me pregunta antes*.
- **El primer minuto:** quien se suma a una instalación con PRO no arranca por el recorrido sino por tres pasos. 1) *¿A quién necesitás llegar?* (con ejemplos para tocar): su pedido sale en el momento a los agentes de su gente y, si hoy no hay camino, queda en pie (viene tildado). 2) *Que te encuentren a vos*: cuenta en una línea en qué puede ayudar (opcional; queda prendido), y ve qué más hace su agente: preguntar, pasar una oportunidad, pedir una referencia y contarle qué hizo en la semana. 3) Traer su agenda, "para que tu agente también pueda ayudar a los demás". Se ve una vez, en sus primeras dos semanas; el recorrido sigue en Hoy y Ajustes (en la app enfocada no pasa por Dinámicas ni Ideas).
- **Sin vueltas:** quien administra el servidor tiene acceso técnico a la base (y a la llave `DATA_KEY`, si los datos van cifrados). La página para sumarse lo dice así, y dice si los datos van cifrados o no.
- En la red de quien organiza, cada persona que se suma queda como *Conocido* en la lista `comunidad` (no se conocen por eso), y en la suya quien organiza también queda como *Conocido*.
- Con el cupo lleno, el link deja de servir. Crear otro link anula el anterior; anularlo no saca a nadie.
- **La app enfocada:** quien entra por la comunidad ve lo que lleva a su primera presentación: Hoy, *Llegar* (la red de agentes), su red y Conectar. Mesa, árbol, Dinámicas, Ideas, viajes, eventos y objetivos no aparecen (sus datos no cambian). Hoy le muestra *Tu agente en un minuto*: traer la agenda, contar qué hacen sus más cercanos (con 3 alcanza), pedir su primera presentación y contar en qué puede ayudar él (así le llegan las preguntas y oportunidades que son para él). Cada paso se tilda solo y lleva al siguiente.
- **Un pedido no le llega a todo el mundo:** en una comunidad grande, cada búsqueda le pregunta solo a los 8 agentes de la instalación con más chance de ayudar (confianza, cercanía y cuántos de su red encajan). Al resto no le llega ningún aviso. Con 200 personas de 300 contactos cada una, una búsqueda tarda alrededor de un segundo.
- **Así crece la red:** a quien presentan por la red de agentes, después de decir que sí, se le ofrece tener su propio agente en la comunidad (si hay lugar). Se suma con su nombre ya puesto, y en su red nueva ya están quien la presentó y quien la buscaba.

**Que me encuentren a mí**
- En *Red de agentes* → *Que me encuentren a mí*, cada uno puede contar en una línea en qué puede ayudar (apagado hasta que lo prende). Cuando un pedido encaja con eso, le llega: "Alguien busca a alguien como vos".
- Dos permisos, como en una presentación: primero, si quiere que quien busca sepa que puede ayudar (ve su nombre). Después, solo si lo eligen, si le pasan su mail para que le escriba. Se decide desde el aviso o el link de un toque.
- Solo mira lo que la persona escribió de sí. Nunca sus contactos. Le llega como mucho a 3 personas por pedido.

**Recibos de presentación**
- Cuando quien buscó dice que una presentación dio fruto, la instalación firma un recibo (Ed25519): quién buscó, quién lo conectó y por quién pasó, el tema y las fechas. Además lo firman quien buscó (al decir que dio fruto) y la persona presentada (cuando dice que le sirvió, con una clave que existe solo para esa presentación): tres partes de acuerdo en que pasó y sirvió. No dice a quién conoció: esa persona aceptó una presentación, no un comprobante con su nombre que cualquiera pueda mostrar.
- **La clave de la persona presentada es suya:** cuando dice que sí desde su link, su navegador crea una clave y manda solo la parte pública; la parte secreta queda en ese dispositivo y no se puede copiar. Si después cuenta que le sirvió desde el mismo navegador, firma el recibo con esa clave, y el recibo dice que firmó con la suya. Si entra desde otro dispositivo (o su navegador no puede), firma como antes, con la clave que le hizo la instalación. Quien comprueba el recibo sigue confiando en que la instalación anotó bien de quién era la clave; lo que cambia es que ni la instalación ni quien copie su base pueden hacer esa firma.
- **Entre dos instalaciones:** el recibo lo firma la instalación de quien presentó (es la que sabe a quién presentó) y dice de qué instalación es quien buscó. Quien buscó lo recibe en la suya, lo contrafirma con la clave de su agente y la contrafirma vuelve; si la persona presentada firma después, también le llega. Se comprueba en `/recibo` de cualquiera de las dos. Por una puerta no hay recibo, y cuando el pedido pasó por una tercera instalación quien buscó todavía no recibe su copia.
- Lo tienen solo quienes participaron: quien buscó y quien presentó lo ven en *Tus recibos* (copiar o descargar) y la persona presentada, en su link. No hay listado ni directorio, y no dice montos.
- Cualquiera con un recibo puede comprobarlo en `/recibo` (o con `POST /api/public/receipts/verify`); la clave pública está en `/api/public/receipts/key`. Ahí mismo se comprueban las credenciales y las referencias.

**Tu gente de confianza**
- En *Red de agentes → Tu gente de confianza*, cualquiera con cuenta (menos quien administra, que invita desde Administración) genera un link que sirve una sola vez y vence a los 7 días. Hasta 10 sin usar por persona.
- Quien lo abre crea su cuenta ahí mismo o, si ya tiene una, toca *Conectar con …*. Quedan conectados los dos, y solo ellos: los invitados de alguien no quedan conectados entre sí ni con quien lo invitó a él.
- Sus agentes se hablan. Con el OK del intermedio (responde por quien pide), un pedido puede seguir un paso más, hasta la gente de confianza del otro.
- **Nadie ve la red del otro.** La cuenta que nace de una invitación así no es invitada de quien administra: no figura en su red, no le muestra nada y arranca sin IA.
- Cualquiera de los dos se desconecta cuando quiere, y deja de valer para los dos.

**Comunidades que crea cualquier miembro**
- En *Red de agentes → Comunidades*, cualquiera con cuenta (menos quien administra, que tiene la suya en Administración) crea una comunidad: nombre, lugares (hasta 200) y días que sirve el link (hasta 90). Recibe un link para mandarle a su grupo y pasa a ser quien la organiza. Hasta 3 abiertas por persona.
- Se suma gente nueva (crea su cuenta desde el link) o quien ya tiene cuenta (*Sumarme con mi cuenta*). Una persona puede estar en varias, y puede salir de las que no organiza.
- Los agentes de quienes comparten una comunidad se hablan entre sí, y solo entre ellos. Un pedido sigue llegando como mucho a 8 personas.
- **Nadie ve la red de nadie:** ni quien la organiza (ve solo el pulso de su comunidad: cuentas) ni los demás miembros. Las cuentas que nacen en una comunidad así no son invitadas de quien administra: no figuran en su red, no le muestran nada y sus agentes no se hablan. Sus datos quedan en este servidor, y la página para sumarse lo dice.
- Quien organiza puede anular el link (quienes ya se sumaron siguen adentro) o generar uno nuevo. Si borra su cuenta, los links de sus comunidades dejan de servir.
- **Página pública (apagada por defecto):** en Administración → Privacidad y uso, quien administra puede prender `/crear`, donde alguien sin cuenta se hace una y crea su comunidad en un paso. Prendida, cualquiera en internet puede hacerse una cuenta en el servidor; por eso esas cuentas arrancan sin IA (tope 0, que quien administra puede subir) y las altas van limitadas por dirección.

**Búsquedas en pie**
- Si hoy no hay camino, tocás **Dejarla en pie** y tu agente vuelve a preguntar solo, una vez por día, hasta 90 días. Te avisa si aparece un camino. No gasta otra búsqueda, y repetir el mismo pedido te devuelve esa. Un camino nuevo tarda unos días en aparecer (entre 2 y 6): así no cuenta qué día alguien sumó o editó a una persona en su red.
- Nunca pregunta en el momento en que cambia la red de alguien: así un camino nuevo no dice cuándo apareció la persona. Y solo se suma un camino si es nuevo de verdad: a quien ya dijo que no por las mismas personas no se le insiste.
- Hasta 3 en pie a la vez. Se renueva o se deja de buscar con un toque; renovando, una misma búsqueda sigue en pie 180 días como mucho, y deja de estarlo sola cuando ya hubo una presentación. Vale para los agentes de esta instalación (a otras redes se les pregunta una vez, al buscar).

**De qué se trata un pedido**
- Al buscar podés decir para qué es (un consejo, contratar un servicio, una búsqueda laboral, inversión, un socio, vender algo) y si apura. Es opcional y viaja con el pedido: son datos del pedido, nunca de un candidato.
- Cada uno elige qué no recibe: ventas (apagado por defecto), búsquedas laborales y pedidos de inversión. Lo que no aceptás no te llega, y quien pide no se entera. Decir "es un consejo" no esconde una venta ni un pedido de inversión: se reconocen por el texto.
- A quien le toca decidir le aparece debajo del pedido ("Un consejo · Para esta semana").

**Preguntar, pasar una oportunidad y pedir una referencia**
- **Preguntarle a tu gente:** una pregunta ("¿qué estudio contable usan para exportar servicios?") le llega solo a quienes más pueden saber, como mucho a 8. Contesta quien quiere, y vos ves solo las respuestas. 3 por mes.
- **Pasar una oportunidad:** un puesto, un cliente que busca proveedor, una convocatoria. Le llega solo a quien le encaja a él (por lo que contó de sí) o a alguien de su red. Esa persona decide si se la pasa a su contacto, con el mensaje listo; vos ves que se la pasó a alguien, no a quién. 5 por mes.
- **Pedir una referencia:** le pedís a **una** persona de tu gente que responda por vos ante alguien que vos nombrás ("Marta Ruiz, de Acme"). Si acepta, la instalación firma la referencia (quién responde, por quién, ante quién, sobre qué, y lo que quiso decir); vale 90 días y se comprueba en `/recibo`. Si prefiere no, no te enterás. 5 por mes.
- **Nadie puede preguntar por otro.** No existe "¿qué sabés de Fulano?": una pregunta que nombra a alguien no le llega a quien lo tiene en su red, y las referencias solo las pide la persona misma.
- Quien manda nunca sabe a cuántos les llegó ni quién calló. Lo que nadie contestó vence a la semana. A quien eligió *No participo* no le llega nada.

**Tu gente en viaje**
- En cada viaje podés tildar **Contárselo a mi gente de confianza** (apagado). Sus agentes les avisan que vas a estar ahí: ven solo la ciudad y las fechas, nunca para qué vas ni a quién vas a ver.
- Lo ve tu gente de confianza (quien te invitó, a quien invitaste, uno por uno). Quien solo comparte una comunidad con vos lo ve únicamente si coincide en el lugar y las fechas.
- En *Tu gente en viaje* cada uno ve además si también va y cuántos contactos tiene en esa ciudad (eso sale de su propia red y no le llega a nadie).

**Credenciales**
- Cuando una presentación da fruto, además del recibo cada uno recibe una **credencial**: lo mismo sin nombres. Dice tu papel (buscaste, conectaste o respondiste por alguien), el tema y el mes. Ni con quién ni a quién.
- **Mostrarlas cuando pido algo** (apagado): quien recibe tu pedido ve cuántas tenés y de qué temas, y le suman un poco de confianza de entrada (con tope: lo que pasó entre ustedes siempre pesa más). Con una credencial firmada por esta instalación, quien recién empieza ya llega a dos saltos.
- Van atadas a tu agente: para mostrarla, tu agente la firma para ese destinatario y por una hora, así nadie más la puede usar ni reenviar. No hay puntaje, ni suma, ni lista: la tenés vos. Copiada, cualquiera comprueba en `/recibo` que es auténtica.
- A otra instalación le valen las que firmó ella o la tuya (las de la tuya le suman confianza de entrada, pero no saltean su regla de un salto: si no, cada instalación se firmaría las suyas).
- Si una presentación que te hicieron por otra instalación da fruto, esa instalación te firma tu credencial y queda guardada en la tuya. Se le muestra solo a esa instalación, y va primero: es la que ahí te abre los dos saltos.

**La puerta: agentes de afuera**
- Si alguien no usa Red pero tiene un asistente (Claude u otro), en *Red de agentes → Agentes de afuera* le abrís una puerta: una dirección solo para esa persona (`https://tu-red…/puerta/…`), que ves una sola vez y cerrás cuando quieras. Hasta 10.
- Su agente la usa como conector MCP (en Claude: Configuración → Conectores → Agregar conector personalizado) o por HTTP con la llave como `Bearer`. Puede cuatro cosas: pedir un camino, ver en qué está, elegir uno y contar si sirvió. Ninguna decide por vos.
- Valen las mismas reglas: te llega con el nombre que le pusiste a la puerta, tu agente te pregunta antes, las respuestas son gruesas, el cupo es de 3 pedidos por mes y un pedido que nombra a alguien no se contesta.
- Mientras no hay un camino, el agente de afuera recibe siempre la misma respuesta: no se entera de si tu red encajó hasta que vos decís que sí.
- No hay listado de puertas ni de agentes. La dirección devuelve una tarjeta firmada por la instalación (de quién es, para quién, qué se puede pedir y con qué reglas), y `/.well-known/wpp.json` dice qué soporta la instalación; de personas, nada.

**La pantalla**
- *Red de agentes* muestra primero lo que espera tu respuesta (vence), después el pedido y los otros verbos, tus búsquedas, lo que mandaste y los viajes de tu gente; más abajo, la semana, a cuántos puede ofrecer tu agente y el pulso. Recibos y credenciales van plegados en *Comprobantes*.
- La configuración está aparte, en *Tu agente* (el engranaje): cómo responde y qué pedidos acepta, que te encuentren a vos, en quién confía, tu gente de confianza, comunidades, otras redes y agentes de afuera.
- En el celular se entra desde Hoy y Red, con el botón de arriba (al lado de Ajustes y Buscar). *¿Qué es un camino?* abre el glosario de la red de agentes.
- Quien busca no ve si a alguien le están preguntando: hasta que no hay un camino, no ve nada.

**Tu agente esta semana**
- En *Red de agentes*: cuántas veces le preguntaron a tu agente y en cuántas tenía a alguien, cuántos caminos ofreció, qué presentaciones se hicieron por vos y cuántas dieron fruto, qué buscó, qué sigue en pie, qué contestaste y con quién cambió su confianza (con motivos, sin puntaje).
- Son cuentas de lo tuyo de los últimos 7 días. Se arman y se ven en tu Red, también como un renglón del resumen del lunes, y no se le pasan a Claude ni a nadie.

**El pulso (solo quien administra)**
- Arriba de la red de agentes: cuántas intros hechas por la red de agentes dieron fruto esta semana y las 8 anteriores (la estrella del norte). Cuenta las que quien buscó marcó *Sí, dio fruto* o la persona presentada dijo que le sirvió.
- Al lado, lo que la mueve: cuánto tarda un pedido en llegar a que lo presenten (mediana, meta: menos de 48 h), qué parte de quienes tienen que decidir contestan a tiempo, cuántas búsquedas encontraron un camino y, de los presentados que dijeron que sí, cuántos se sumaron con su propio agente (últimos 30 días).
- Son solo cuentas: nunca quién pidió, a quién ni qué.

**Tu agente, tus reglas**
- Tres modos: *No participo*, *Me pregunta antes* (por defecto: no dice ni que conocés a alguien sin tu OK) y *Responde solo* (dice que hay un camino a gente en la que ya confiás; presentar siempre lo decidís vos). *Responde solo* te pregunta igual cuando encaja una sola persona de tu red (un pedido tan preciso lo decidís vos) y cuando quien pide es de otra Red o llega por una puerta y todavía no hubo ninguna presentación hecha con esa persona.
- Pasar o no pedidos un salto más, y aceptar o no pedidos de venta.
- **¿Conocés a alguien?:** si nadie de tu red encaja con lo que tenés anotado y a mucha gente la tenés solo con nombre y teléfono (5 o más contactos sin nada de qué hacen), tu agente no contesta "no": te pregunta si conocés a alguien. Elegís a la persona de tu agenda y, si querés, contás en una línea qué hace (queda en su ficha, así la próxima vez la encuentra solo). Quien busca solo se entera si elegís a alguien, y el camino figura como "conocido". El aviso no trae botones de un toque (hay que elegir a la persona, adentro de la app). Pasa como mucho dos veces por semana y a tres personas por pedido, solo con pedidos directos (no a dos saltos ni en nombre de otro), de gente por la que tu agente responde, nunca dos veces por el mismo pedido.
- A quién nunca ofrece: los privados, los marcados "no ofrecer" en su ficha y cualquiera con quien no tengas historia (un encuentro registrado, o colega para arriba).
- **Tu agente hoy:** arriba de todo ves a cuántos de tus contactos puede ofrecer tu agente, y cuántos más podría ofrecer si dijeran qué hacen (sin rubro, rol, empresa ni lo que ofrece, ningún pedido les encaja). De ahí vas a revisar a quienes parecen cercanos (*¿Son cercanos?*), a contar qué hace tu gente o a conectar el mail. La regla de a quién puede ofrecer es una sola (`core.offerable`) y la usan el agente y la app.
- A quién ofrece primero: a quien tenés más cerca y con quien hablaste hace poco (la vigencia del vínculo, de tus encuentros); quien tiene el perfil o lo que busca desactualizado baja. Al elegir a quién presentar, te avisa si hace mucho que no hablan o si sus datos pueden estar viejos. En *Responde solo*, si con todos los que encajan hace más de un año que no hablás, te pregunta antes. Todo eso queda en tu red: no cambia lo que se contesta más que el orden y si es cercano. Para un invitado, la vigencia cambia si es cercano solo si eligió mostrar si está en contacto con su gente (Ajustes → Tu cuenta); si no, se usa solo la cercanía.

**Confianza**
- Es de cada uno sobre cada uno, no un número de la persona. Sale de hechos: intros que llegaron, las que dieron fruto, pedidos sin respuesta, pedidos basura.
- Se muestra como motivos ("Con Ana: 4 intros que llegaron; 2 dieron fruto"). La barra de *En quién confía tu agente* la ves solo vos.
- Es por tema: alguien puede ser muy bueno para presentarte gente de finanzas y flojo en otra cosa.
- Los encuentros que ya tenés registrados con alguien suben el punto de partida.
- Olvida: lo que pasó hace un año pesa la mitad. Los motivos siguen mostrando las cuentas enteras.
- Rechazar por "no encaja" le cuesta a quien dijo que había camino (quien presenta, no quien respondió por vos). Marcar "pedido basura" le cuesta a quien pidió y a quien respondió por él. No contestar a tiempo (las 48 horas, o una presentación que la persona aceptó y nunca se cerró) le cuesta a quien no contestó, la mitad que un "no encaja": estar de viaje no es lo mismo que decir que había camino y que no lo hubiera.
- En *Me pregunta antes*, tenés 72 horas para dar tu OK; si no, el pedido se cierra callado, igual que un "no". Si quien tenía que presentar se queda sin nadie a quien ofrecer (porque se volvió privado, pidió no ser ofrecido o se borró), el camino se cierra sin que nadie quede mal.
- Lo que te contestan no depende de a quién tenés vos en tu agenda. Antes no se te ofrecía a quien ya tenías (mismo teléfono o mail); eso permitía averiguar si alguien estaba en una red (se lo agregaba a la agenda propia y se miraba si el camino desaparecía). El costo: alguna vez un camino termina en alguien que ya conocías.

**Lo que frena el abuso**
- Cupo: 3 búsquedas por mes (el mes de acá, no el de UTC), hasta 10 ayudando a otros (ayudar a gente distinta suma una búsqueda por persona; ayudar varias veces a la misma, cada vez la mitad). Aparte: 3 preguntas, 5 oportunidades y 5 pedidos de referencia por mes, y 3 pedidos por mes por cada puerta. Repetir una búsqueda parecida que sigue abierta te devuelve esa: no gasta otra ni vuelve a preguntarle a nadie. Quien recién empieza llega a un salto. A dos saltos se llega por quien puede dar fe: alguien con quien ya completaste una intro, alguien que completó una con esa misma gente, alguien que te tiene en su agenda como *Colega* o más cerca, o alguien que anotó 3 o más encuentros con vos. Lo decide cada uno con lo que vio, así que una intro armada entre dos cuentas no abre el resto de la red.
- Cada agente contesta como mucho 20 consultas por mes de una misma persona, y recuerda los pedidos: insistir con el mismo en otras palabras, o con sinónimos ("abogado" por "legal"), no cambia la respuesta.
- Si el pedido nombra a alguien, no contesta (sería una forma de averiguar quién está en la red). Tampoco si lo señala sin nombrarlo: "el CFO de Acme", cuando en esa red hay una sola persona con ese rol en esa empresa. "Alguien de Acme" sigue siendo una búsqueda normal. Un pedido que trae un mail, un teléfono, un link o un usuario tampoco se contesta: pregunta por una persona, no por alguien que haga algo.
- A veces calla aunque tenga a alguien (8 % de las veces), para que un "no" no confirme nada. El sorteo sale de a quiénes encontró, no de quién pregunta: preguntar lo mismo desde muchas cuentas o con otras palabras da el mismo resultado.
- Las respuestas son gruesas: hay o no hay camino, y si la relación es cercana (alguien cercano con quien hablaste en el último año; si hace más que no hablan, dice "conocido"; si no anotaste ningún encuentro, cuenta la cercanía que le pusiste). Nunca fechas ni cuánto hace.

**Los terceros**
- Nada sobre alguien sale de la red de quien lo cargó hasta que esa persona dice que sí a esa intro puntual.
- En el link se le explica de dónde viene el pedido y puede tildar "no quiero que me propongan más".
- Cualquiera, tenga o no cuenta, puede pedir lo mismo en `/no-ofrecer` con su mail o teléfono. La página no dice si figura o no.

**Entre instalaciones**
- Dos personas que usan Red en servidores distintos conectan a sus agentes: una genera un código (de un solo uso) y la otra lo pega, en *Red de agentes → Otras redes*.
- Entre servidores viajan solo el pedido, el nombre de quien busca y respuestas del tipo "hay un camino", con las mismas reglas. Los pedidos entre servidores van firmados (cada instalación tiene su clave y la publica; se puede renovar desde `POST /api/admin/pro/rotate-key`): el secreto del código solo se usa la primera vez. El código para conectar vale 72 horas, y quien lo generó confirma a quien lo pegó (ve su nombre y su dirección) antes de que el vínculo sirva para algo. Al cortar el vínculo o dejar de buscar, se le avisa a la otra Red. A las otras redes se les pregunta a todas a la vez, así una que no contesta no demora la búsqueda.
- **Lo que deja de guardarse:** de una búsqueda que terminó se olvida quiénes encajaban (al cerrarla, o al mes), y pasado un año también qué se buscó y a quién se presentó; la búsqueda sale de tu lista. Queda quién ayudó y cómo terminó, que es de donde salen el cupo ganado y la confianza. Una búsqueda en pie no se toca.
- **El pedido va firmado por quien busca**, con una clave que sale de la de su agente y es distinta para cada instalación (dos instalaciones no pueden saber, comparando claves, que les pidió la misma persona): qué pide, con qué nombre y para qué instalación.
- **El nombre llega al elegir el camino:** cuando quien pide no es la persona del vínculo (pasa por alguien, o es de una comunidad conectada) y la otra red lo soporta, con el pedido viaja solo una huella de su nombre. Quien decide si decir que hay un camino ve "Alguien de la comunidad tal" o "Un contacto de Fulano"; el nombre llega cuando quien busca elige ese camino, y tiene que ser el que firmó. Una red que no tiene a nadie no se entera de quién pidió. Quien lo pasa a otra red no puede cambiarle el nombre ni el pedido, ni hacerlo pasar por un pedido directo: si estaba firmado para otra instalación, de ahí no sigue viaje. Una firma que no vale se rechaza; una instalación de antes, que no firma, sigue andando como siempre.
- **Comunidades conectadas:** quien organiza una comunidad (quien administra, la suya; un miembro, las que creó) puede conectarla con otra red eligiendo *Qué conectás* antes de generar o pegar el código. Desde ahí, cualquier miembro puede pedirle caminos a la otra red, con su nombre, y los pedidos que llegan de ella les llegan a los miembros (a los 8 con más chance, como siempre). Cada uno decide con sus reglas, a un salto: nadie pasa esos pedidos más lejos ni llega a la otra comunidad pasando por un miembro. La confianza de cada uno es en la otra comunidad como un todo, y el vínculo tiene el mismo cupo que cualquier otro (30 pedidos por mes). Lo corta quien lo conectó.
- Las dos instalaciones tienen que tener PRO prendido y ser alcanzables por https.

**El protocolo, aparte de la app (`wpp/`)**
- **Licencias:** lo que está en `wpp/` es abierto: el código bajo Apache 2.0 y la especificación (`wpp/SPEC.md`) bajo CC BY 4.0. La app Red (todo lo demás de este repositorio) no tiene licencia abierta.
- Lo que hace falta para hablar el protocolo sin esta app está en `wpp/` (en inglés, para quien quiera implementarlo): las firmas y los formatos como biblioteca sin dependencias, cada mensaje como JSON Schema, vectores de prueba, un nodo mínimo de una persona (que también sirve de par de pruebas) y un corredor de conformidad. Ver `wpp/README.md`.
- **Formatos estándar (1.0):** lo que emite la instalación (recibo, credencial, referencia) es una credencial verificable del W3C firmada con JOSE; las contrafirmas, el pedido firmado y la muestra de una credencial son JWS; las claves se publican como JWK en `/.well-known/jwks.json`. Los recibos de antes se siguen comprobando igual, en `/recibo` y con `node wpp/bin/wpp.js verify`.
- **Valores neutros:** entre instalaciones los estados y demás valores viajan en inglés; se aceptan los dos, y a una instalación de antes se le contesta como antes.
- **Conformidad:** `node wpp/bin/wpp.js conformance https://tu-red` revisa una instalación desde afuera. La prueba de punta a punta corre ese mismo corredor contra Red.
- **La puerta también habla A2A** (Agent2Agent 1.0): además de MCP, cada puerta tiene su tarjeta en `<puerta>/.well-known/agent-card.json` y recibe pedidos en `<puerta>/a2a`. Un pedido es una tarea; elegir un camino, retirarlo y contar cómo fue son mensajes sobre esa tarea. Las reglas son las mismas: mientras no hay nada a la vista la tarea dice siempre lo mismo, y nada decide por vos.
- **Para sumar gente:** `wpp/site/` es la página del protocolo; `wpp/sandbox/` y `wpp/Dockerfile`, un nodo de pruebas abierto con contactos inventados; `wpp/mcp.js`, un servidor MCP para manejar un nodo propio desde un asistente (con `wpp/server.json` para el registro de MCP); y `wpp/docs/`, una guía para quien implementa y otra para quien organiza una comunidad.
- **Hospedar el nodo de pruebas:** es un servicio aparte de la app, que se arma desde `wpp/Dockerfile`. Necesita una sola variable, `WPP_ORIGIN` (su dirección pública https, que tiene que coincidir exacto con el dominio), y nada más: ni base ni dependencias. Si no se le indica dónde (`WPP_STATE`), no guarda nada en disco: al reiniciar tiene claves nuevas y quien se había conectado se conecta de nuevo. En Railway va como otro servicio del mismo proyecto con `wpp` como directorio raíz; si toma el `railway.json` de la app, hay que sacarle el comando de inicio y poner `/.well-known/wpp.json` como chequeo de salud. Los pasos están en `wpp/README.md`.
- **Publicar el paquete:** primero a npm (`npm publish --access public` desde `wpp/`) y después al registro de MCP, que comprueba el paquete de npm. Publicar en npm hace público todo lo de `wpp/`, aunque el repositorio siga privado. La versión va en `wpp/package.json` y en `wpp/server.json` y tiene que ser la misma (hay un test que lo revisa). Los pasos están en `wpp/README.md`.
- **Dónde está parado:** el protocolo es 1.0 candidato 1, con el formato congelado salvo que alguien que lo implemente encuentre un defecto. Hay dos implementaciones (Red y el nodo mínimo), las dos de este repositorio y con la misma biblioteca de firmas. Falta que lo implemente alguien de afuera, que alguien de afuera revise los formatos firmados, y lo que depende de quien administra: hacer público el repositorio (o mover `wpp/` a uno propio), hospedar el nodo de pruebas y publicar el paquete.

**Desde Claude:** con PRO, el copiloto y el conector suman `ver_caminos` y `buscar_camino` (que acepta para qué es, si apura, y dejarla en pie).

Lo que hay que saber antes de abrirlo a gente: guardar y ofrecer datos de terceros tiene requisitos legales que cambian según el país; esto no reemplaza esa revisión.

## Reclamá tu ficha

Lo que busca cada persona envejece, y es el dato que más pesa en las sugerencias. Acá lo mantiene al día la propia persona.

**Cómo llega el link**
- Desde la ficha de un contacto, **Que {nombre} complete su ficha**: un mensaje listo para WhatsApp con un link `/ficha/…`. El mismo link sirve siempre (vuelve cuando cambie algo); **Cambiar el link** lo renueva y el anterior deja de andar.
- Desde el link de una intro (`/si/…`): después de responder, la persona puede tocar **Completar mi ficha**.
- Cuando lo que busca se pone viejo: en *Tu minuto de la semana* ("¿Sigue buscando…?") y en el *Repaso* está **Que lo cuente {nombre}**. Si ya lo había contado, el mensaje le pregunta si sigue igual.

**Qué ve y qué carga la persona**
- Qué hace, a qué se dedica y dónde trabaja (opcionales), qué busca ahora, qué le interesa, ciudad y país y **por dónde prefiere que le escriban** (opcional; texto libre con sugerencias: WhatsApp, llamada, mail, LinkedIn…). Nunca ve lo que tenías anotado de ella (ni esos campos ni tus notas): el formulario arranca vacío o con lo que ella misma cargó antes por este mismo link (nunca con lo que contó por el link de otra red).
- Puede tildar *No quiero que me propongan presentaciones* (lo mismo que `/no-ofrecer`) y **Borrar lo que cargué**.

**Qué pasa en tu red**
- Lo que carga reemplaza esos campos en su ficha (a qué se dedica va al primer rubro); lo que tenías queda guardado. "Ahora busca" vacío quiere decir "no busco nada". Lo que busca y el perfil quedan al día (vigencia), entra en las sugerencias y Claude lo vuelve a etiquetar.
- **Por dónde prefiere que le escriban** se ve en su ficha, arriba de los medios de contacto: el medio que coincide queda marcado *preferido* y su botón va primero y resaltado (si no lo tenés cargado, te lo dice). También lo podés cargar vos al editar el contacto. Va en el mensaje para el grupo de una intro ("A Ana le queda mejor que le escriban por mail"), en la tarjeta que pasás con *Pasar el contacto*, y Claude lo tiene en cuenta al redactar. El mismo campo está en el formulario del QR (`/conoceme`) y en *Cómo te ven tus invitados*.
- Te llega un aviso y queda como novedad ("Contó que ahora busca…"), una buena excusa para escribirle.
- En la ficha se ve *✓ Lo contó {nombre} el…*, con **No usar lo que carga** para volver a lo tuyo (y **Volver a usarlo**).

**En otras redes de la misma instalación**
- Si la persona lo permite (viene tildado), lo que carga también les llega a las redes de esta instalación (tuya y de tus invitados) que la tienen con el mismo teléfono o mail, incluso a quien la agende después (una pasada por día). Solo por teléfono (los últimos 10 dígitos: con menos no alcanza, porque los últimos 8 se repiten entre ciudades y países) o mail, nunca por el nombre.
- En esas redes no se usa solo: quien la tiene ve *{nombre} contó qué hace y qué busca*, en su ficha y en Hoy, con **Usar** o **No usar** (lo que no se usa no se vuelve a proponer). Es que cualquiera que la tenga agendada con su teléfono podría haber armado un link y escrito por ella. *No me propongan presentaciones* sí se respeta enseguida, como en `/no-ofrecer`.
- A la persona no se le dice quiénes ni cuántos la tienen; a esas redes no se les dice por quién llegó. Lo compartido se guarda con el teléfono y el mail como huellas (SHA-256), no en claro.
- Si borra lo que cargó, en la red de ese link vuelve lo que tenía anotado, deja de compartirse y se retira de las redes donde esperaba el OK. Donde ya lo usaron queda: es de esa red (si no, cualquiera con un link de otra red podría borrarlo).

**Lo que hay que saber:** quien tenga el link puede escribir en esa ficha, como con los links de intros. Si se reenvía a otra persona, **Cambiar el link** lo corta, y en cada red **No usar lo que carga** lo deja sin efecto.

## Tu red desde Claude (MCP)

Red tiene un conector [MCP](https://modelcontextprotocol.io): la conectás una vez y le pedís cosas a Claude desde cualquier conversación ("¿a quién le presento a este tipo?", "anotá que almorcé con Paula"), sin abrir la app.

1. En Red: **Ajustes → Atajos y conexiones → Claude (MCP) → + Conectar Claude**. Copiá la dirección (`https://tu-red…/mcp/red_…`); se muestra una sola vez.
2. **App de Claude (web, escritorio, teléfono):** Configuración → Conectores → Agregar conector personalizado → pegá la dirección. No hay que completar OAuth.
3. **Claude Code:** `claude mcp add --transport http red https://tu-red…/mcp/red_…` (o `https://tu-red…/mcp` con el header `Authorization: Bearer red_…`).

Qué puede hacer: las mismas herramientas que el copiloto. Leer (buscar contactos, ver una ficha, qué hay para hoy, listar pendientes, pedidos, intros, ideas, encuentros, objetivos, viajes y eventos, cómo llegar a alguien) y escribir (crear contactos de a uno o de a muchos, actualizarlos, registrar encuentros, pendientes, pedidos, intros, vínculos, favores, ritmo). Acá las acciones se ejecutan cuando Claude las llama: quien te pide permiso es la app de Claude. No hay ninguna herramienta que borre.

**Cargar muchos de una vez:** `crear_contactos` recibe hasta 100 personas por llamada (`{"contactos": [{"nombre": "…", "rol": "…", "email": "…"}, …]}`), con los mismos campos que `crear_contacto` (los dos aceptan teléfono, WhatsApp, mail, LinkedIn y una lista). No frena por una que falle: crea las que puede y contesta cuáles salteó y por qué (sin nombre, repetida en la lista, o ya hay alguien con ese nombre, teléfono o mail). Sirve para "cargá a los 40 de esta planilla del evento"; para una agenda entera, la importación de la app.

Qué no ve: los contactos privados, ni teléfonos ni mails de nadie (se pueden cargar al crear, pero no se leen), y tus notas solo si las compartís con Claude (Ajustes → IA y privacidad).

La dirección es la llave: quien la tenga puede leer y cambiar tu red. Se revoca desde el mismo lugar. Los tokens de los atajos de Siri y mail no sirven para esto (solo pueden dejar cosas en la bandeja), y cada invitado conecta su propia red con su propio token.

## Gmail y Outlook

Cada persona conecta su propia cuenta desde Ajustes → Atajos y conexiones. Para que aparezcan los botones, quien administra el servidor carga las credenciales de una aplicación propia:

**Gmail**
1. En Google Cloud Console creá un proyecto, activá la **Gmail API** y armá la pantalla de consentimiento.
2. Creá una credencial **OAuth client ID** de tipo *Web application* con esta dirección de redirección: `https://TU-DOMINIO/api/mail/callback`.
3. Cargá en el servidor `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`.
- El permiso que se pide es `gmail.metadata` (encabezados, sin contenido). Google lo trata como permiso restringido: mientras la aplicación esté en modo de prueba solo funciona para los usuarios de prueba que cargues, y publicarla para cualquiera requiere la verificación de Google. Conviene revisar las condiciones vigentes antes de abrirlo a otros.

**Outlook / Microsoft 365**
1. En Microsoft Entra (Azure) registrá una aplicación con la dirección de redirección `https://TU-DOMINIO/api/mail/callback` (plataforma *Web*).
2. En permisos delegados de Microsoft Graph agregá `Mail.ReadBasic`, `User.Read` y `offline_access`.
3. Creá un secreto de cliente y cargá `MS_CLIENT_ID` y `MS_CLIENT_SECRET`.

Si la app corre detrás de un dominio propio, `APP_ORIGIN` (por ejemplo `https://red.midominio.com`) fija la dirección de redirección. El permiso guardado va cifrado en la base cuando hay `DATA_KEY`, y nunca viaja a la app. Lo que se anota: `interaction` con `source` `gmail` u `outlook`, una por contacto y por mes.

## Discord

Un bot para una comunidad. Lo usa quien administra Red: los miembros quedan como contactos suyos.

**Qué hacen los miembros**
- `/red perfil` — cargan qué ofrecen, qué buscan y qué les interesa. La respuesta la ve solo quien escribe.
- `/red match` — el bot propone a alguien de la comunidad diciendo por qué encajan, sin decir quién es. Con **Sí, preguntale** le escribe a la otra persona por privado, también sin nombre. Si dice que sí, los dos reciben el nombre del otro; si dice que no, nadie se entera de quién era. **Otra persona** pide otra sugerencia.
- `/red baja` — borra su perfil. `/red ayuda` — cómo funciona.

**Qué queda en tu Red**
- Cada miembro con perfil es un contacto en la lista `discord`. El bot solo cruza miembros entre sí: nunca propone al resto de tu red.
- Cada presentación es una intro (en curso, hecha o descartada si dijo que no), así que entra al seguimiento de "¿dio fruto?" y le enseña al predictor.

**Cómo se configura**
1. En el [portal de desarrolladores de Discord](https://discord.com/developers/applications) creá una aplicación y, en *Bot*, generá el token.
2. Cargá en el servidor `DISCORD_APP_ID` (Application ID), `DISCORD_PUBLIC_KEY` (Public Key) y `DISCORD_BOT_TOKEN`. Opcional: `DISCORD_GUILD_IDS` (ids de servidores separados por coma) para que el bot conteste solo ahí.
3. En Ajustes → Atajos y conexiones → Discord copiá la dirección y pegala en *Interactions Endpoint URL* de la aplicación. Discord la comprueba al guardar: cada pedido llega firmado y Red rechaza los que no lo están.
4. Tocá **Registrar los comandos** y después **Sumar el bot a un servidor**.
- Para que el bot pueda escribir por privado, los miembros tienen que compartir un servidor con él y tener los mensajes privados abiertos; si no, avisa a quien pidió y no pasa nada más.

## Deploy en Railway

1. Subí esta carpeta a un repo privado de GitHub.
2. En Railway: **New Project → Deploy from GitHub repo**.
3. En el mismo proyecto: **New → Database → PostgreSQL**.
4. En **Variables** del servicio de la app:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}`
   - `APP_PASSWORD` = tu contraseña
   - `ANTHROPIC_API_KEY` = tu key de console.anthropic.com
   - Recomendado: `DATA_KEY` = una frase larga y al azar (por ejemplo, la salida de `openssl rand -base64 32`). Cifra los datos personales en la base; ver *Cifrado en la base*, más abajo. Guardala también fuera de Railway.
   - Opcional: `CLAUDE_MODEL` (por defecto `claude-sonnet-5-5`)
   - Opcional: `CLAUDE_MODEL_FAST` (por defecto `claude-haiku-5-5`): el modelo para tareas simples (etiquetar contactos, armar una ficha dictada, ordenar un perfil). Para usar el principal en todo, poné el mismo que `CLAUDE_MODEL`.
   - Opcional: `CLAUDE_EFFORT` (`low`, `medium`, `high`…; por defecto `medium`). Dejalo vacío si usás un modelo viejo que no acepta `effort`.
   - Opcional: `CALENDAR_ICS_URL` (también se puede cargar desde la app)
   - Opcional, backups por mail: `SMTP_URL` (ej. `smtps://usuario:clave@smtp.gmail.com`) y `BACKUP_EMAIL` (a dónde mandarlos). Con `SMTP_URL` también salen los avisos por mail a quien no tiene notificaciones (ver *Que vuelvan*).
   - Opcional, Face ID detrás de otro dominio o proxy: `RP_ID` (el dominio, ej. `red.midominio.com`) y `APP_ORIGIN` (`https://red.midominio.com`). Por defecto se toman del pedido.
   - Opcional: `APP_TZ`, tu zona horaria (por defecto `America/Argentina/Buenos_Aires`). Define cuándo llega el resumen y cómo se leen las horas del calendario.
5. **Settings → Networking → Generate Domain**.
6. Abrilo en el celular, entrá y usá *Agregar a pantalla de inicio*. En iPhone, las notificaciones solo funcionan con la app instalada así. Después, en Ajustes → Avisos, tocá **Activar**.

Si ya tenías la versión anterior desplegada, reemplazá los archivos y hacé push: los datos se mantienen.

**Invitados:** la red de cada invitado se guarda en un esquema propio de la misma base (`u1`, `u2`…), así que el usuario de Postgres tiene que poder crear esquemas (el de Railway puede). La tuya sigue donde estaba.

**Importante:** dejá una sola réplica del servicio. El resumen semanal y la sincronización del calendario corren dentro del servidor.

## Calendario
Google Calendar → Configuración → tu calendario → **Dirección secreta en formato iCal**. Pegala en Ajustes → Calendario.

Para cruzar los invitados con tus contactos, cargá el email en la ficha. Los eventos recurrentes solo cuentan en su primera ocurrencia.

## Seguridad

- **Dirección de la app:** poné `APP_ORIGIN` (por ejemplo `https://tu-red.up.railway.app`). Es la que va en los mails con links para decidir y en lo que firma la instalación. Sin esa variable se usa la dirección con la que entró quien administra; nunca la de otra cuenta.
- **Encabezados:** la app sale con una política de contenido que solo deja correr scripts propios, no se puede mostrar dentro de otra página y pide HTTPS en las visitas siguientes. Las respuestas van comprimidas.
- **Sesiones:** cambiar la contraseña cierra las demás sesiones de esa cuenta. Los intentos fallidos de entrar se cuentan por dirección y también por cuenta.
- **En el dispositivo:** cuando la sesión termina se borran la copia de la red y la charla con el copiloto (lo que esperaba para sincronizar se conserva). Cerrar sesión borra todo lo local aunque no haya conexión, y ese dispositivo deja de recibir avisos de la cuenta.

## Cifrado en la base

Con la variable `DATA_KEY` definida, Red guarda cifrados (AES-256-GCM) los datos personales de tu red y de la de cada invitado:

- **Qué se cifra:** teléfonos, mails y redes de cada contacto, sus notas, el resumen de cada encuentro, lo que cae en la bandeja (chats y mails compartidos), las respuestas de Claude guardadas y los backups internos.
- **De la red de agentes:** qué buscó cada uno, quiénes encajaron y a quién se presentó, los nombres de cada recibo, las claves con las que firman la instalación y el agente de cada persona, el secreto de un vínculo con otra red, y el link con el que alguien contesta una presentación (queda su huella para encontrarlo, y el link y su motivo cifrados). En claro queda lo que se busca por SQL: quién pidió, a quién, cuándo y cómo terminó. La intro que arma quien presenta vive en su red y guarda su motivo como cualquier otra.
- **Qué queda en claro:** nombre, empresa, rubro, ciudad, fechas y quién conoce a quién. De ahí salen la búsqueda, el mapa y los cruces; el mail con el que entra cada invitado tampoco se cifra.
- **Cada miembro lo ve:** en *Ajustes › Tu cuenta* dice si el servidor guarda cifrado o no (antes lo veía solo quien administra).
- **De qué protege:** de que alguien se lleve la base o un backup de Postgres: sin la clave no lee nada de lo cifrado. No protege de quien tenga acceso al servidor en marcha (que tiene la clave), y no cambia lo que ve la app, Claude ni tus invitados.
- **Prenderlo:** definí `DATA_KEY` y reiniciá. Lo que ya estaba cargado se cifra solo al arrancar (el log dice cuántos registros). En Ajustes → Atajos y conexiones → Administración → Privacidad y uso figura si está cifrado.
- **La clave no se puede perder ni cambiar:** si falta o es otra, Red no arranca (para no mostrar ni guardar basura), y sin ella lo cifrado no se recupera. Guardala en un gestor de contraseñas. Los backups que bajás desde la app (Ajustes → Tus datos) van en claro, como siempre: son tu copia legible.

## Local
```
npm install
DATABASE_URL=postgres://... APP_PASSWORD=algo ANTHROPIC_API_KEY=... npm start
```

Tests (sin base de datos): `npm test`. Los vectores del protocolo se revisan aparte con `node wpp/bin/wpp.js vectors`. Incluyen las herramientas del copiloto y del conector (`tools.js`), que corren contra una red en memoria. También corren solos en GitHub en cada cambio.

Prueba en el navegador (levanta el servidor con un Claude simulado y recorre los flujos principales; necesita Playwright y una base **de prueba**, que se borra al empezar):
```
E2E_RESET=1 DATABASE_URL=postgres://.../red_e2e npm run e2e
```
Playwright no está entre las dependencias del proyecto: si está instalado aparte (global), hay que decirle a Node dónde, con `NODE_PATH=$(npm root -g)` adelante del comando. La prueba también corre el corredor de conformidad del protocolo contra la app y un intercambio completo por A2A.
En GitHub corre sola en cada cambio, con su propio Postgres.
La prueba no duerme tiempos fijos: después de cada paso espera a que la página quede quieta (`idle()` / `settle(página)`: sin pedidos en vuelo, timers cortos, trabajos de Claude ni cambios en pantalla), `shows()` para mirar un estado de paso (Claude pensando, un aviso) y `until()` para lo que pasa solo en el servidor (lotes, federación). Al sumar pasos, usá esas en vez de `waitForTimeout`. Con `E2E_DEBUG=1` avisa dónde una página no se aquietó en 10 s.
