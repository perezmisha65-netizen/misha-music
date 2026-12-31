import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 4173);
const accessToken = process.env.MP_ACCESS_TOKEN || "";
const currency = "USD";
const price = 2;
const productId = "regueton-galaxy";
const productTitle = "Reguetón Galaxy";
const beatFile = path.resolve(process.env.BEAT_FILE || path.join(root, "private", "regueton_galaxy.wav"));
const publicBaseUrl = process.env.PUBLIC_BASE_URL || "";
const grantsByPayment = new Map();
const publicFiles = new Map([
  ["/", path.join(root, "index.html")],
  ["/index.html", path.join(root, "index.html")],
  ["/assets/regueton-galaxy-cover.mp4", path.join(root, "assets", "regueton-galaxy-cover.mp4")],
  ["/assets/regueton-galaxy-preview.wav", path.join(root, "assets", "regueton-galaxy-preview.wav")]
]);
const mimeTypes = new Map([
  [".html", "text/html; charset=utf-8"],
  [".mp4", "video/mp4"],
  [".wav", "audio/wav"]
]);

function sendJson(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(JSON.stringify(body));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > 4096) {
        const error = new Error("La solicitud es demasiado grande.");
        error.statusCode = 413;
        reject(error);
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        const error = new Error("La solicitud no contiene JSON válido.");
        error.statusCode = 400;
        reject(error);
      }
    });
    request.on("error", reject);
  });
}

function validPublicBaseUrl() {
  if (!publicBaseUrl) return false;
  try {
    const url = new URL(publicBaseUrl);
    return url.protocol === "https:" || ["localhost", "127.0.0.1"].includes(url.hostname);
  } catch {
    return false;
  }
}

function sendFile(request, response, filePath, download = false) {
  let stat;
  try {
    stat = statSync(filePath);
  } catch {
    sendJson(response, 404, { error: "El archivo solicitado no está disponible." });
    return;
  }
  if (!stat.isFile()) {
    sendJson(response, 404, { error: "El archivo solicitado no está disponible." });
    return;
  }

  let status = 200;
  let start = 0;
  let end = stat.size - 1;
  const headers = {
    "Accept-Ranges": "bytes",
    "Cache-Control": download ? "private, no-store" : path.extname(filePath) === ".html" ? "no-cache" : "public, max-age=3600",
    "Content-Length": stat.size,
    "Content-Type": download ? "application/octet-stream" : mimeTypes.get(path.extname(filePath)) || "application/octet-stream",
    "X-Content-Type-Options": "nosniff"
  };

  if (download) {
    headers["Content-Disposition"] = 'attachment; filename="Regueton-Galaxy-Misha-Music.wav"';
    headers["Accept-Ranges"] = "none";
  } else if (request.headers.range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range);
    if (!match || (!match[1] && !match[2])) {
      response.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      response.end();
      return;
    }
    if (match[1]) {
      start = Number(match[1]);
      end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
    } else {
      const suffixLength = Number(match[2]);
      start = Math.max(stat.size - suffixLength, 0);
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= stat.size) {
      response.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      response.end();
      return;
    }
    status = 206;
    headers["Content-Length"] = end - start + 1;
    headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
  }

  response.writeHead(status, headers);
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  const stream = createReadStream(filePath, { start, end });
  stream.on("error", (error) => {
    console.error("No se pudo transmitir el archivo solicitado.", error);
    if (!response.headersSent) sendJson(response, 500, { error: "No se pudo leer el archivo solicitado." });
    else response.destroy(error);
  });
  stream.pipe(response);
}

async function createPreference(request, response) {
  if (!accessToken || !validPublicBaseUrl()) {
    sendJson(response, 503, { error: "El pago aún no está configurado en el servidor." });
    return;
  }
  if (!existsSync(beatFile)) {
    sendJson(response, 503, { error: "La descarga segura aún no está configurada." });
    return;
  }

  const body = await readJson(request);
  if (body.productId !== productId) {
    sendJson(response, 400, { error: "El producto solicitado no es válido." });
    return;
  }

  const externalReference = randomUUID();
  const baseUrl = new URL(publicBaseUrl);
  const backUrl = (paymentState) => {
    const url = new URL("/", baseUrl);
    url.searchParams.set("payment", paymentState);
    return url.toString();
  };
  const preference = {
    items: [{
      id: productId,
      title: productTitle,
      description: "Licencia digital del beat Reguetón Galaxy",
      quantity: 1,
      currency_id: currency,
      unit_price: price
    }],
    external_reference: externalReference,
    back_urls: {
      success: backUrl("success"),
      failure: backUrl("failure"),
      pending: backUrl("pending")
    },
    auto_return: "approved",
    statement_descriptor: "MISHA MUSIC",
    metadata: { product_id: productId }
  };

  let result;
  try {
    const mpResponse = await fetch("https://api.mercadopago.com/checkout/preferences", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "X-Idempotency-Key": externalReference
      },
      body: JSON.stringify(preference)
    });
    result = await mpResponse.json();
    if (!mpResponse.ok) {
      console.error("Mercado Pago rechazó la preferencia.", mpResponse.status, result.message || result.error);
      sendJson(response, 502, { error: "Mercado Pago no pudo iniciar el pago. Revisa la cuenta y la moneda configurada." });
      return;
    }
  } catch (error) {
    console.error("No se pudo conectar con Mercado Pago.", error);
    sendJson(response, 502, { error: "No se pudo conectar con Mercado Pago. Inténtalo de nuevo." });
    return;
  }

  const checkoutUrl = accessToken.startsWith("TEST-") ? result.sandbox_init_point : result.init_point;
  if (!checkoutUrl) {
    sendJson(response, 502, { error: "Mercado Pago no devolvió un enlace de pago." });
    return;
  }
  sendJson(response, 200, { checkoutUrl });
}

async function verifyPayment(request, response) {
  if (!accessToken) {
    sendJson(response, 503, { error: "La verificación de pagos aún no está configurada." });
    return;
  }
  const body = await readJson(request);
  const paymentId = String(body.paymentId || "");
  const externalReference = String(body.externalReference || "");
  if (!/^\d{1,30}$/.test(paymentId) || !/^[0-9a-f-]{36}$/i.test(externalReference)) {
    sendJson(response, 400, { error: "Los datos de pago no son válidos." });
    return;
  }

  let payment;
  try {
    const mpResponse = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (mpResponse.status === 404) {
      sendJson(response, 404, { error: "Mercado Pago no encontró este pago." });
      return;
    }
    if (!mpResponse.ok) {
      console.error("No se pudo verificar el pago en Mercado Pago.", mpResponse.status);
      sendJson(response, 502, { error: "No se pudo verificar el pago. Inténtalo de nuevo." });
      return;
    }
    payment = await mpResponse.json();
  } catch (error) {
    console.error("Falló la consulta de verificación en Mercado Pago.", error);
    sendJson(response, 502, { error: "No se pudo verificar el pago. Inténtalo de nuevo." });
    return;
  }

  const containsProduct = (payment.additional_info?.items || []).some((item) => item.id === productId)
    || String(payment.description || "").includes(productTitle);
  const paymentIsValid = payment.status === "approved"
    && payment.external_reference === externalReference
    && payment.currency_id === currency
    && Math.abs(Number(payment.transaction_amount) - price) < 0.001
    && containsProduct;
  if (!paymentIsValid) {
    sendJson(response, 409, { error: "El pago todavía no está aprobado o no corresponde a este beat." });
    return;
  }
  if (!existsSync(beatFile)) {
    sendJson(response, 503, { error: "El pago se confirmó, pero la descarga aún no está configurada. Contacta a soporte." });
    return;
  }

  const now = Date.now();
  for (const [id, grant] of grantsByPayment) {
    if (grant.expiresAt <= now) grantsByPayment.delete(id);
  }
  let grant = grantsByPayment.get(String(payment.id));
  if (!grant) {
    grant = { token: randomBytes(32).toString("base64url"), expiresAt: now + 30 * 60 * 1000, downloads: 0 };
    grantsByPayment.set(String(payment.id), grant);
  }
  if (grant.downloads >= 5) {
    sendJson(response, 410, { error: "Este enlace alcanzó el límite de descargas. Contacta a soporte." });
    return;
  }
  sendJson(response, 200, { downloadUrl: `/api/download?token=${grant.token}` });
}

const server = createServer(async (request, response) => {
  const requestUrl = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
  try {
    if (requestUrl.pathname === "/api/config" && request.method === "GET") {
      sendJson(response, 200, {
        checkoutReady: Boolean(accessToken && validPublicBaseUrl() && existsSync(beatFile)),
        price,
        currency
      });
      return;
    }
    if (requestUrl.pathname === "/api/create-preference" && request.method === "POST") {
      await createPreference(request, response);
      return;
    }
    if (requestUrl.pathname === "/api/verify-payment" && request.method === "POST") {
      await verifyPayment(request, response);
      return;
    }
    if (requestUrl.pathname === "/api/download" && request.method === "GET") {
      const token = requestUrl.searchParams.get("token") || "";
      if (!/^[A-Za-z0-9_-]{40,}$/.test(token)) {
        sendJson(response, 403, { error: "El enlace de descarga no es válido." });
        return;
      }
      const paymentId = [...grantsByPayment].find(([, grant]) => grant.token === token)?.[0];
      const grant = paymentId ? grantsByPayment.get(paymentId) : null;
      if (!grant || grant.expiresAt <= Date.now() || grant.downloads >= 5) {
        sendJson(response, 403, { error: "El enlace expiró o alcanzó el límite de descargas." });
        return;
      }
      if (!existsSync(beatFile)) {
        sendJson(response, 404, { error: "El archivo del beat no está disponible." });
        return;
      }
      grant.downloads += 1;
      sendFile(request, response, beatFile, true);
      return;
    }
    if (["GET", "HEAD"].includes(request.method) && publicFiles.has(requestUrl.pathname)) {
      sendFile(request, response, publicFiles.get(requestUrl.pathname));
      return;
    }
    sendJson(response, 404, { error: "No se encontró la página solicitada." });
  } catch (error) {
    console.error("Error al procesar la solicitud.", error);
    if (!response.headersSent) sendJson(response, error.statusCode || 500, { error: error.message || "Error interno." });
    else response.destroy(error);
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Misha Music disponible en http://localhost:${port}`);
});
