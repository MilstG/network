# Red — tu red de contactos para ser superconector

App web personal (PWA) para mapear tu red, entender sus dinámicas y conectar gente: por negocio, por un favor puntual o por afinidad.

## Qué hace

**Hoy** (la pantalla de inicio)
- Lo que conviene hacer hoy: pendientes que vencen, cumpleaños, intros esperando respuesta, novedades de tu gente, quién se enfría y una intro para hacer. Cada cosa se resuelve con un toque o se oculta por hoy.
- Botones para contar un encuentro, sacarle una foto a una tarjeta o nota, y anotar un pendiente.
- Aviso a la mañana con lo del día (se puede apagar en Resumen → Hoy).

**Pendientes**: lo que quedaste en hacer, con fecha y aviso. Se crean a mano, desde un encuentro o los detecta Claude cuando contás qué pasó ("le mando el contador el viernes").

**Red**
- **Anillos:** cercanía en anillos con nombre, rubros en sectores teñidos, vínculos curvos y tenues. El tamaño de cada persona dice cuántos grupos une (puentes), las relaciones cálidas brillan y las que se enfrían se ven escarchadas. Las intros sugeridas son líneas animadas con un **+** para presentar.
- **Grupos (redes grandes):** con más de 40 contactos el mapa arranca resumido: tu núcleo alrededor tuyo y el resto en burbujas por rubro (tamaño = gente, anillo = cuántos se enfrían, grosor = vínculos entre grupos). Marca los **huecos** (grupos que no se tocan). Tocás un grupo y se abre con sus personas más importantes y quién lo conecta con otros mundos.
- **El mundo de una persona:** sus vínculos, a qué grupos llega a un salto, qué intro conviene hacer y cuántos grupos une.
- **Grafo:** fuerzas agrupadas por rubro, arrastre, zoom con dos dedos.
- **Colorear por** rubro, temperatura o cercanía, y filtros: núcleo, puentes, se enfrían.
- **Evolución:** ▶ reproduce cómo creció la red mes a mes; los nuevos aparecen con un pulso. Pantalla completa para el mapa.
- **Números:** contactos (y nuevos del mes), % de relaciones al día, puentes y cosas para conectar. Quién cuenta como puente (gente de 2, 3 o 4+ grupos) se elige en Resumen → Mapa.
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
- **Intros sugeridas:** por reglas y por Claude. Al descartar una te pregunta **¿por qué no?**: *ya se conocen* (queda el vínculo), *no tiene sentido* (aprende y sugiere menos cruces de ese tipo), *no es el momento* (vuelve en un mes) o *no me animo*. Las intros que dan fruto también le enseñan qué funciona.
- **Pasar el contacto:** desde la intro, mandale a uno la tarjeta (vCard) del otro, sin tus notas.
- **Doble opt-in por WhatsApp:** Claude redacta los mensajes.
- **Mesa óptima:** arma una cena o evento que maximiza las conexiones nuevas. Claude te dice cómo sentarlos y de qué pueden hablar.
- **Llegar a alguien:** la cadena de presentaciones más cálida hasta un contacto, o hasta una descripción (por ejemplo, "alguien de iGaming en Malta").

**Ideas**
- Tus ideas, con lo que les falta y quién de la red lo cubre.
- **Ver en el mapa:** resalta en los anillos o en el grafo a quiénes suman a la idea, con la cadena de intros más cálida desde vos hasta cada uno y un botón para pedir la intro.
- Ideas que salen de cruzar a tu gente, propuestas por Claude.
- Perfiles que le faltan a tu red.

**Ficha de contacto**
- Rubros múltiples con su rol, cercanía, qué ofrece, qué busca ahora y qué le interesa.
- **Medios de contacto:** varios teléfonos, WhatsApp, emails, Instagram, LinkedIn, Telegram, X, web u otros. Botones para escribir, llamar o copiar.
- **Cumpleaños** (con o sin año) y **listas** propias (por ejemplo, "cena" o "inversores") para filtrar en la búsqueda y en la mesa óptima.
- **Excusa para escribir:** para los que se enfrían, un mensaje listo (cumpleaños, algo que busca y alguien de tu red que lo ayuda, o un pendiente). Con IA, lo redacta Claude.
- Quién te lo presentó y a quién te presentó.
- Balance de favores e historial.
- **Brief con IA** antes de verlo. Si conectaste el calendario, ~30 minutos antes de una reunión con alguien de tu red te llega un aviso que abre el brief, y en Hoy ves las reuniones del día.
- **Quién te lo presentó:** al cargarlo (en el formulario o contando un encuentro), esas dos personas quedan vinculadas en la red automáticamente.
- **Edición rápida:** tocá qué ofrece, qué busca, qué le interesa o las notas y se editan ahí mismo.
- **Papelera:** borrar un contacto se puede deshacer; queda 30 días en Resumen → Papelera con sus vínculos e intros.
- **Elegir varios** en Buscar: agregar a una lista, cambiar la cercanía, marcar como privados o borrar.

**Intros paso a paso**
- Doble opt-in con estado: le preguntaste a A, A dijo que sí, le preguntaste a B… La app te recuerda si alguno no contesta, y si alguno dice que no, la archivás.
- Cuando una intro da fruto, anotás qué generó (cliente, trabajo, socio, inversión…) y un monto opcional. En Dinámicas ves el valor total de tus intros.

**Seguimiento de intros**
- A las 2-3 semanas de una intro, la app (y una notificación) te pregunta si dio fruto. Un toque para marcarlo, o "todavía no" para que vuelva a preguntar más adelante.

**Carga de datos**
- **Atajo de Siri:** "Oye Siri, anotá en Red…" manda lo que dictás a la bandeja (Resumen → Atajos tiene el paso a paso y el token).
- **Mail reenviado:** con un servicio de mail entrante (Postmark, SendGrid, Mailgun o Cloudflare) apuntado a `/api/hook/email?token=…`, cada mail cae en la bandeja.
- **Foto:** una tarjeta personal, una nota a mano o una captura; Claude arma el contacto, los pendientes y lo demás para que lo revises.
- **Novedades de vida:** cambios de trabajo, mudanzas, hijos… Claude las detecta en lo que contás y te las propone como excusa para escribir.
- **Link para pedidos:** un link público para que cualquiera te pida una intro; el pedido cae en Conectar (Resumen → Link para que te pidan intros).
- **Importar:** archivos vCard (.vcf) o CSV de Google Contacts, iCloud, Outlook o LinkedIn, y en Android la agenda del teléfono. Los posibles repetidos quedan destildados.
- **Duplicados:** detecta contactos con el mismo nombre, teléfono o email y los une, con su historial completo.
- **Backups:** uno automático por semana (se guardan los últimos 8, y por mail si configurás SMTP), uno manual cuando quieras, y **restaurar** desde un backup guardado o un archivo. Antes de restaurar se guarda una copia de lo actual.
- **Face ID:** entrá con Face ID o huella (passkeys) en vez de la contraseña (Resumen → Seguridad).
- **Registrar encuentro:** dictás, escribís o pegás un chat. Claude lo convierte en contactos, vínculos, pedidos, favores e ideas, y lo revisás antes de guardar.
- **Repaso semanal:** 5 minutos para confirmar qué sigue buscando tu gente ("¿Paula sigue buscando socio?"), así las sugerencias no se basan en datos viejos.
- **Devolvé la mano:** en Hoy aparece quién te hizo un favor que todavía no devolviste, y si busca algo, quién de tu red lo puede ayudar.
- **Calendario:** cada 30 minutos revisa las reuniones que terminaron y te pregunta cómo fueron.
- **Compartir desde WhatsApp (Android):** Exportar chat → Red. El chat cae en la bandeja.

**Resumen semanal:** los lunes a las 9 (hora local), con notificación push. También avisa los cumpleaños del día.

**App instalable y sin conexión**
- Se instala como app (Android, iPhone, escritorio), con accesos directos para registrar un encuentro o buscar.
- Sin señal, abre con los últimos datos y guarda lo que cargues; lo sincroniza solo cuando vuelve la conexión. Los chats que compartas sin conexión quedan esperando para procesarse.
- Tema claro u oscuro (automático o a elección en Resumen → Apariencia).

## IA (Claude)
- **Etiquetado automático:** cada vez que guardás un contacto, Claude normaliza qué ofrece, qué busca, qué le interesa y su sector, con términos canónicos. Así "capital" y "fondos" coinciden, y también "busca local" con "tiene planta baja comercial". Con esas etiquetas trabaja también el matching local.
- **Matchmaker semanal:** propone intros, ideas y huecos de la red. Se guarda en cache y se puede refrescar con "Pensar con IA".
- **Privacidad:** un contacto marcado como **privado** nunca se comparte con Claude (ni sus encuentros ni sus pedidos); y en Resumen → Privacidad con Claude podés dejar de mandar tus notas.
- **Contexto "Sobre vos"** (en Resumen → Inteligencia): le dice a Claude qué buscás vos, para que priorice mejor.

## Deploy en Railway

1. Subí esta carpeta a un repo privado de GitHub.
2. En Railway: **New Project → Deploy from GitHub repo**.
3. En el mismo proyecto: **New → Database → PostgreSQL**.
4. En **Variables** del servicio de la app:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}`
   - `APP_PASSWORD` = tu contraseña
   - `ANTHROPIC_API_KEY` = tu key de console.anthropic.com
   - Opcional: `CLAUDE_MODEL` (por defecto `claude-sonnet-5-5`)
   - Opcional: `CALENDAR_ICS_URL` (también se puede cargar desde la app)
   - Opcional, backups por mail: `SMTP_URL` (ej. `smtps://usuario:clave@smtp.gmail.com`) y `BACKUP_EMAIL` (a dónde mandarlos).
   - Opcional, Face ID detrás de otro dominio o proxy: `RP_ID` (el dominio, ej. `red.midominio.com`) y `APP_ORIGIN` (`https://red.midominio.com`). Por defecto se toman del pedido.
   - Opcional: `APP_TZ`, tu zona horaria (por defecto `America/Argentina/Buenos_Aires`). Define cuándo llega el resumen y cómo se leen las horas del calendario.
5. **Settings → Networking → Generate Domain**.
6. Abrilo en el celular, entrá y usá *Agregar a pantalla de inicio*. En iPhone, las notificaciones solo funcionan con la app instalada así. Después, en Resumen → Notificaciones, tocá **Activar**.

Si ya tenías la versión anterior desplegada, reemplazá los archivos y hacé push: los datos se mantienen.

**Importante:** dejá una sola réplica del servicio. El resumen semanal y la sincronización del calendario corren dentro del servidor.

## Calendario
Google Calendar → Configuración → tu calendario → **Dirección secreta en formato iCal**. Pegala en Resumen → Calendario.

Para cruzar los invitados con tus contactos, cargá el email en la ficha. Los eventos recurrentes solo cuentan en su primera ocurrencia.

## Local
```
npm install
DATABASE_URL=postgres://... APP_PASSWORD=algo ANTHROPIC_API_KEY=... npm start
```

Tests (sin base de datos): `npm test`. También corren solos en GitHub en cada cambio.
