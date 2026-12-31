# Misha Music

Tienda de un solo beat con portada de video en bucle, preview de 60 segundos, carrito y checkout con Mercado Pago.

## Configuración local

Requiere Node.js 20.6 o posterior. Copia el audio original completo a `private/regueton_galaxy.wav`; esa carpeta no se publica ni se incluye en Git.

1. Copia `.env.example` a `.env`.
2. Configura `MP_ACCESS_TOKEN` con el access token privado de tu cuenta de Mercado Pago. No lo pongas en el HTML ni lo subas al repositorio.
3. En producción, configura `PUBLIC_BASE_URL` con la URL HTTPS del sitio y `BEAT_FILE` con la ruta privada del audio completo.
4. Ejecuta `npm start`.

## Activar pagos de Mercado Pago

Abre el [panel oficial de desarrolladores de Mercado Pago México](https://www.mercadopago.com.mx/developers/panel), inicia sesión y crea una aplicación para obtener las credenciales. Guarda el access token de producción como `MP_ACCESS_TOKEN` en las variables privadas del servidor; nunca lo compartas ni lo publiques en Git.

El checkout crea una preferencia de Mercado Pago para el beat de $2 USD. Después del retorno, el servidor verifica el pago aprobado, importe, moneda y producto antes de habilitar una descarga temporal del audio completo. Sin token y audio privado configurados, el pago permanece deshabilitado y no aparece la descarga.

La tienda aún no puede cobrar hasta que configures las credenciales y publiques el servidor con HTTPS. Confirma también que tu cuenta de Mercado Pago admita cobros en USD.

El like se guarda localmente en el navegador de cada visitante.
