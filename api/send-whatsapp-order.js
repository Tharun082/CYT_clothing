// ==========================================================================
// CYT_clothing — WhatsApp Business Cloud API Serverless Endpoint (Vercel)
// Sends the ACTUAL customized Order Sheet PNG (+ optional raw artworks)
// directly as real WhatsApp image messages to your business WhatsApp number.
//
// Required Environment Variables (set in Vercel Project Settings — never in JS):
//   WHATSAPP_TOKEN            - Meta WhatsApp Business permanent access token
//   WHATSAPP_PHONE_NUMBER_ID  - Meta WhatsApp Business Phone Number ID
//   WHATSAPP_TO_NUMBER        - Receiver number with country code (e.g. 918973068736)
// ==========================================================================

const GRAPH_VERSION = 'v21.0';
const MAX_BASE64_LEN = 12 * 1024 * 1024; // ~9 MB binary limit

function parseDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  if (match[2].length > MAX_BASE64_LEN) return null;
  return {
    mimeType: match[1],
    buffer: Buffer.from(match[2], 'base64'),
  };
}

async function uploadMediaToWhatsApp(buffer, mimeType, filename, phoneNumberId, token) {
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('file', new Blob([buffer], { type: mimeType }), filename);

  const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const data = await res.json();
  if (!res.ok || !data.id) {
    throw new Error((data.error && data.error.message) || 'WhatsApp media upload failed');
  }
  return data.id;
}

async function sendImageMessage({ to, mediaId, caption, phoneNumberId, token }) {
  const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      type: 'image',
      image: {
        id: mediaId,
        caption: String(caption || '').slice(0, 1024),
      },
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error((data.error && data.error.message) || 'WhatsApp send image failed');
  }
  return data;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const token = process.env.WHATSAPP_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const to = (process.env.WHATSAPP_TO_NUMBER || '918973068736').replace(/\D/g, '');

  if (!token || !phoneNumberId || !to) {
    return res.status(500).json({
      ok: false,
      error: 'Missing WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, or WHATSAPP_TO_NUMBER env vars.',
    });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const parsedOrder = parseDataUrl(body.orderImageDataUrl);
    if (!parsedOrder) {
      return res.status(400).json({ ok: false, error: 'Valid orderImageDataUrl (PNG/JPG/WebP) is required.' });
    }

    const orderFilename = String(body.filename || 'CYT-order.png').replace(/[^a-zA-Z0-9._-]/g, '_');
    const orderMediaId = await uploadMediaToWhatsApp(
      parsedOrder.buffer,
      parsedOrder.mimeType,
      orderFilename,
      phoneNumberId,
      token
    );

    const caption = String(body.caption || 'New CYT_clothing order');
    const sent = [];
    sent.push(await sendImageMessage({ to, mediaId: orderMediaId, caption, phoneNumberId, token }));

    // Also send any raw customer-uploaded artwork images right after the Order Sheet photo
    const artworks = Array.isArray(body.artworks) ? body.artworks.slice(0, 6) : [];
    for (const art of artworks) {
      const parsedArt = parseDataUrl(art && art.dataUrl);
      if (!parsedArt) continue;
      const artName = String(art.name || 'artwork.png').replace(/[^a-zA-Z0-9._-]/g, '_');
      const artMediaId = await uploadMediaToWhatsApp(
        parsedArt.buffer,
        parsedArt.mimeType,
        artName,
        phoneNumberId,
        token
      );
      sent.push(
        await sendImageMessage({
          to,
          mediaId: artMediaId,
          caption: `${body.orderRef || 'Order'} — ${art.label || 'Artwork'} (${artName})`,
          phoneNumberId,
          token,
        })
      );
    }

    return res.status(200).json({ ok: true, count: sent.length });
  } catch (err) {
    return res.status(502).json({ ok: false, error: err && err.message ? err.message : 'Failed to send WhatsApp image' });
  }
};
