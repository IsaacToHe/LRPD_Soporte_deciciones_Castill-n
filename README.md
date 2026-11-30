# Interbank · Soporte de decisiones

Portal web con autenticación de SQL Server y CRUD dinámico sobre las bases de datos `conexionBM` y `econoBM`, con identidad visual corporativa de Interbank.

## Ejecución local (Windows)

1. Abre `Instalar.bat` con doble clic para verificar/instalar Node.js 24+ y las dependencias.
2. Abre `Ejecutar.bat` con doble clic y mantén la ventana abierta mientras usas el sistema.
3. Entra en [http://127.0.0.1:3000/](http://127.0.0.1:3000/) e inicia sesión con tu usuario y contraseña de SQL Server.

Para cambiar el puerto o servidor localmente, copia `.env.example` a `.env` y ajusta las variables.

## Subir a GitHub

1. Inicializa Git y crea el primer commit (`.gitignore` ya excluye `node_modules/`, `.vercel/` y `.env`):

```bash
git init
git add .
git commit -m "Portal Interbank Soporte de decisiones listo para Vercel"
git branch -M main
git remote add origin https://github.com/TU-USUARIO/TU-REPOSITORIO.git
git push -u origin main
```

## Desplegar en Vercel

El repositorio incluye `api/index.js` y `vercel.json` listos para ejecutarse como función serverless con Node.js `26.x` (compatible con Node 24+), y sesiones cifradas con AES-256-GCM en cookie `HttpOnly` compatibles con funciones sin estado.

### 1. Variables de entorno obligatorias en Vercel

En **Project Settings → Environment Variables**, configura:

- `SESSION_SECRET`: Cadena aleatoria larga (por ejemplo de 32+ caracteres) para cifrar las cookies de sesión.
- `SQL_HOST`: Dirección pública o túnel hacia tu SQL Server (en producción Vercel no puede alcanzar la IP privada de red local `192.168.18.58`).
- `SQL_PORT`: Puerto de SQL Server (por defecto `1433`).

### 2. Variables opcionales de TLS y bases de datos

- `SQL_DATABASES`: Lista separada por comas (por defecto `conexionBM,econoBM`).
- `SQL_CA_PEM`: Contenido completo del certificado PEM público si tu servidor usa certificado autofirmado.
- `SQL_TLS_SERVER_NAME`: Nombre CN esperado en el certificado TLS (por ejemplo `SSL_Self_Signed_Fallback`).
- `SQL_TRUST_SERVER_CERTIFICATE`: Usa `true` solo si conectas mediante túnel de desarrollo con certificado autofirmado sin CA configurada.

## Conexión con SQL Server

Cada petición autenticada abre una conexión cifrada con las credenciales de la sesión y la cierra al finalizar la consulta. `sql-server.pem` contiene únicamente el certificado público para validar el servidor local predeterminado y no incluye claves privadas ni contraseñas.
