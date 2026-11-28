type StructuredResponseOptions = {
  apiKey: string;
  model: string;
  instructions: string;
  content: any[];
  schemaName?: string;
  schema: any;
  maxOutputTokens?: number;
  timeoutMs?: number;
};

function dataUrlPart(value: unknown, kind: 'image' | 'document') {
  const raw = String(value || '').trim();
  const match = raw.match(/^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) throw new Error(kind === 'image' ? 'Format foto referensi tidak valid.' : 'Format PDF tidak valid.');
  return { type: kind, mime_type: match[1].toLowerCase(), data: match[2] };
}

function toGeminiInputPart(part: any) {
  if (part?.type === 'input_text') return { type: 'text', text: String(part.text || '') };
  if (part?.type === 'input_image') return dataUrlPart(part.image_url, 'image');
  if (part?.type === 'input_file') return dataUrlPart(part.file_data, 'document');
  if (part?.type === 'text' && typeof part.text === 'string') return part;
  if (part?.type === 'image' && typeof part.data === 'string') return part;
  if (part?.type === 'document' && typeof part.data === 'string') return part;
  throw new Error('Format input Gemini tidak dikenali.');
}

export async function createStructuredResponse(options: StructuredResponseOptions) {
  let response: Response;
  try {
    response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: {
        'Api-Revision': '2026-05-20',
        'x-goog-api-key': options.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: options.model,
        system_instruction: options.instructions,
        store: false,
        input: options.content.map(toGeminiInputPart),
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: options.schema,
        },
        generation_config: {
          max_output_tokens: options.maxOutputTokens ?? 8192,
          thinking_level: options.model === 'gemini-4-argon' ? 'high' : 'low',
        },
      }),
      signal: AbortSignal.timeout(Math.max(1000, options.timeoutMs ?? 45000)),
    });
  } catch (cause: any) {
    if (cause?.name === 'TimeoutError' || cause?.name === 'AbortError') {
      const error: any = new Error('Gemini terlalu lama merespons. Coba lagi atau pilih model yang lebih cepat.');
      error.status = 504;
      throw error;
    }
    throw cause;
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error: any = new Error(payload?.error?.message || `Gemini API request gagal (${response.status}).`);
    if (response.status === 429) {
      const details = Array.isArray(payload?.error?.details) ? payload.error.details : [];
      const retry = details.find((detail: any) => typeof detail.retryDelay === 'string')?.retryDelay;
      const reason = String(payload?.error?.message || '').split(options.apiKey).join('[key]').slice(0, 750);
      error.message = ['Gemini membatasi permintaan untuk ' + options.model + ' (429).', reason,
        retry ? 'Coba lagi setelah ' + retry + '.' : 'Cek batas model ini di Google AI Studio.'].filter(Boolean).join(' ');
    }
    error.status = response.status;
    error.code = payload?.error?.status || payload?.error?.code;
    throw error;
  }

  const text = (payload?.steps || [])
    .filter((step: any) => step.type === 'model_output')
    .flatMap((step: any) => step.content || [])
    .filter((part: any) => part.type === 'text')
    .map((part: any) => part.text || '')
    .join('');

  if (!text) {
    const reason = payload?.error?.message || payload?.status || 'Gemini tidak menghasilkan teks JSON.';
    const error: any = new Error(String(reason));
    error.status = 502;
    throw error;
  }
  return { text, usage: payload.usage || null };
}

export function parseJsonOutput(text: string) {
  const cleaned = String(text || '').trim();
  try { return JSON.parse(cleaned); } catch {}
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced) {
    try { return JSON.parse(fenced[1].trim()); } catch {}
  }
  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  if (first >= 0 && last > first) return JSON.parse(cleaned.slice(first, last + 1));
  throw new Error('Gemini mengembalikan JSON yang tidak valid.');
}

