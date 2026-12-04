# Casa Olivo: reservaciones de salones (Supabase + Firestore)

## Dónde conectar las bases de datos
1. `server/.env` (copia `server/.env.example`): `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_KEY` y `FIREBASE_SERVICE_ACCOUNT`.
2. `server/firebase-service-account.json`: llave privada descargada de Firebase (no la subas a GitHub).
3. El código que usa esos valores está al inicio de `server/server.js`, en el bloque "CONEXIÓN A LAS BASES DE DATOS".

## Pasos
1. Supabase > SQL Editor: ejecuta `sql/schema.sql`. Authentication > Providers: deja Email activo (para pruebas, desactiva "Confirm email").
2. Firebase > Firestore Database: crea la base y pega `firebase/firestore.rules` en Rules.
3. `cd server && npm install && cp .env.example .env` (llena los datos) y `npm start`.
4. Abre http://localhost:3000, crea una cuenta y conviértela en admin: `update usuarios set rol='admin' where correo='tu@correo.com';`

## Autenticación, roles y permisos
- Autenticación: Supabase Auth; el mismo `usuarios.id` se usa como `usuario_id` en Firestore.
- Roles (`usuarios.rol`): `admin`, `empleado`, `cliente`. Se asignan en `server/server.js` con `role(...)` en cada ruta.
- Reglas en la nube: RLS activo en Supabase y `firebase/firestore.rules` bloquean el acceso directo; solo la API accede.
