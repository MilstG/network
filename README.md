# Red — tu red de contactos para ser superconector

App web personal (PWA) para mapear tu red, entender sus dinámicas y conectar gente: por negocio, por un favor puntual o por afinidad.

## Qué hace

**Red**
- Dos vistas del mapa:
  - **Anillos:** cada contacto se ubica según cercanía y se colorea por rubro.
  - **Grafo interactivo:** podés arrastrar nodos, hacer zoom con dos dedos y tocar un nodo para ver su vecindario.
- **Evolución:** un slider muestra cómo creció la red mes a mes.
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
- **Intros sugeridas:** por reglas y por Claude.
- **Doble opt-in por WhatsApp:** Claude redacta los mensajes.
- **Mesa óptima:** arma una cena o evento que maximiza las conexiones nuevas. Claude te dice cómo sentarlos y de qué pueden hablar.
- **Llegar a alguien:** la cadena de presentaciones más cálida hasta un contacto, o hasta una descripción (por ejemplo, "alguien de iGaming en Malta").

**Ideas**
- Tus ideas, con lo que les falta y quién de la red lo cubre.
- Ideas que salen de cruzar a tu gente, propuestas por Claude.
- Perfiles que le faltan a tu red.

**Ficha de contacto**
- Rubros múltiples con su rol, cercanía, qué ofrece, qué busca ahora y qué le interesa.
- Quién te lo presentó y a quién te presentó.
- Balance de favores e historial.
- **Brief con IA** antes de verlo.

**Carga de datos**
- **Registrar encuentro:** dictás, escribís o pegás un chat. Claude lo convierte en contactos, vínculos, pedidos, favores e ideas, y lo revisás antes de guardar.
- **Calendario:** cada 30 minutos revisa las reuniones que terminaron y te pregunta cómo fueron.
- **Compartir desde WhatsApp (Android):** Exportar chat → Red. El chat cae en la bandeja.

**Resumen semanal:** los lunes a las 9 (hora argentina), con notificación push.

## IA (Claude)
- **Etiquetado automático:** cada vez que guardás un contacto, Claude normaliza qué ofrece, qué busca, qué le interesa y su sector, con términos canónicos. Así "capital" y "fondos" coinciden, y también "busca local" con "tiene planta baja comercial". Con esas etiquetas trabaja también el matching local.
- **Matchmaker semanal:** propone intros, ideas y huecos de la red. Se guarda en cache y se puede refrescar con "Pensar con IA".
- **Contexto "Sobre vos"** (en Resumen → Inteligencia): le dice a Claude qué buscás vos, para que priorice mejor.

## Deploy en Railway

1. Subí esta carpeta a un repo privado de GitHub.
2. En Railway: **New Project → Deploy from GitHub repo**.
3. En el mismo proyecto: **New → Database → PostgreSQL**.
4. En **Variables** del servicio de la app:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}`
   - `APP_PASSWORD` = tu contraseña
   - `SESSION_SECRET` = texto largo al azar
   - `ANTHROPIC_API_KEY` = tu key de console.anthropic.com
   - Opcional: `CLAUDE_MODEL` (por defecto `claude-sonnet-5-5`)
   - Opcional: `CALENDAR_ICS_URL` (también se puede cargar desde la app)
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
