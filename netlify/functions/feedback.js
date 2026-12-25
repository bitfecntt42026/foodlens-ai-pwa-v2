import { jsonResponse } from '../../server/core/analyzer.mjs';
import { handleFeedbackRequest } from '../../server/core/feedback.mjs';

export const handler = async (event) => {
  const method = String(event?.httpMethod || '').toUpperCase();

  if (method === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: { Allow: 'POST, OPTIONS' },
      body: '',
    };
  }

  if (method !== 'POST') {
    return jsonResponse(405, { error: 'Chỉ chấp nhận phương thức POST.' });
  }

  let bodyObj;
  try {
    const rawBody = event?.isBase64Encoded
      ? Buffer.from(event.body || '', 'base64').toString('utf8')
      : String(event?.body || '');
    bodyObj = JSON.parse(rawBody);
  } catch {
    return jsonResponse(400, { error: 'Dữ liệu JSON không hợp lệ.', code: 'INVALID_JSON' });
  }

  const headers = event?.headers || {};
  const clientIp =
    String(headers['x-nf-client-connection-ip'] || headers['x-forwarded-for'] || '')
      .split(',')[0]
      .trim() || 'netlify-client';

  return handleFeedbackRequest({
    body: bodyObj,
    headers,
    clientIp,
    env: { ...process.env, NETLIFY: 'true' },
  });
};
