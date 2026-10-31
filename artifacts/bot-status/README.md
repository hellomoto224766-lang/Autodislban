# Portal web de SaldosB

El portal usa **Telegram Login** para identificar al mismo usuario que ya está
autorizado para usar el bot. No administra usuarios, créditos ni valores fijos:
esas tareas siguen únicamente en Telegram.

## Configuración única de Telegram Login

Antes de que un usuario pueda entrar por primera vez:

1. Publicá el portal en el dominio definitivo, con HTTPS.
2. Abrí **@BotFather** con la cuenta propietaria del bot.
3. Usá el comando de BotFather para configurar el dominio de inicio de sesión
   (`/setdomain`) y registrá el host público del portal, sin rutas ni parámetros.
4. Confirmá que el portal cargue desde ese mismo dominio y que la API esté
   disponible en `/api`.

El botón de Telegram Login redirige a `/api/web/auth/telegram`. El servidor
valida la firma con el token del bot, verifica que el ID siga presente en
`authorized_users` y crea una cookie HTTP-only de duración limitada.

No agregues el token del bot, el secreto de sesión ni credenciales de Twilio al
frontend ni al archivo de este artefacto.