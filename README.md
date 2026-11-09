# Red — tu red de contactos para ser superconector

App web personal (PWA) para mapear tu red, ver sus dinámicas y conectar gente: por negocio, por un favor puntual o por afinidad.

## Pantallas
- **Red**: mapa en anillos por cercanía, color por rubro, nodos mitad y mitad para multi-rubro, líneas de quién conoce a quién y conexiones sugeridas.
- **Dinámicas**: grupos por rubro y cruces entre ellos, huecos, grupos cerrados, puentes, crecimiento, tu rol de superconector y quién se está enfriando.
- **Conectar**: pedidos abiertos (quién lo resuelve, directo o a un salto), personas que deberían conocerse (afinidad o negocio), intros con doble opt-in por WhatsApp y registro de resultados.
- **Ideas**: cada idea con lo que le falta y quién de tu red lo cubre.
- **Ficha**: rubros con su rol, cercanía, qué puede dar y qué le interesa, vínculos, historial.
- **Registrar encuentro**: dictás o escribís qué pasó y Claude lo convierte en contactos, vínculos, pedidos e ideas para revisar antes de guardar. También se puede cargar a mano.
- **Preguntale a tu red**: preguntas libres a Claude sobre tu red (en Conectar e Ideas).

## Deploy en Railway

1. Subí esta carpeta a un repo de GitHub (privado).
2. En Railway: **New Project → Deploy from GitHub repo** → elegí el repo.
3. En el mismo proyecto: **New → Database → PostgreSQL**.
4. En el servicio de la app → **Variables**:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}` (referencia a la base)
   - `APP_PASSWORD` = la contraseña con la que vas a entrar
   - `SESSION_SECRET` = un texto largo al azar (por ejemplo, 40 caracteres)
   - `ANTHROPIC_API_KEY` = tu key de console.anthropic.com
   - Opcional: `CLAUDE_MODEL` (por defecto `claude-sonnet-5-5`)
5. **Settings → Networking → Generate Domain**.
6. Abrí el dominio desde el celular, entrá con la contraseña y usá *Agregar a pantalla de inicio* para instalarla como app.

Alternativa sin GitHub: con la CLI de Railway, ejecutá `railway init` y después `railway up` desde esta carpeta.

La tabla de la base se crea sola al arrancar. Si usás la URL pública de Postgres en vez de la interna, agregá `PGSSL=true`.

## Local
```
npm install
DATABASE_URL=postgres://... APP_PASSWORD=algo npm start
```

## Notas
- Dictado: usa el dictado del navegador (Chrome en Android anda bien). Si no está disponible, usá el micrófono del teclado y después "Procesar con Claude".
- Lo que se manda a Claude: el texto que dictás y la lista de nombres y rubros (para *Procesar*), o un resumen de toda la red (para *Preguntar*).
- Las sugerencias de conexión salen de cruzar "puede ayudar con" y "le interesa" entre contactos que no están vinculados. Cuanto más completes esos campos, mejores son.
