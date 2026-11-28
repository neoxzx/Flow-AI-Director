type StructuredResponseOptions = {
  apiKey: string;
  model: string;
  instructions: string;
  content: any[];
  schemaName?: string;
  schema: any;
  maxOutputTokens?: number;
};

function strictSchema(schema: any): any {
  if (Array.isArray(schema)) return schema.map(strictSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const result = { ...schema };
  if (result.type === 'object' && result.properties && typeof result.properties === 'object') {
    const properties: Record<string, any> = {};
    for (const [key, value] of Object.entries(result.properties)) properties[key] = strictSchema(value);
    result.properties = properties;
    result.required = Object.keys(properties);
    result.additionalProperties = false;
  }
  if (result.type === 'array' && result.items) result.items = strictSchema(result.items);
  if (result.anyOf) result.anyOf = strictSchema(result.anyOf);
  return result;
}

function toOpenAIContentPart(part: any) {
  if (part?.type === 'input_text') return { type: 'input_text', text: String(part.text || '') };
  if (part?.type === 'input_image' && typeof part.image_url === 'string') {
    return { type: 'input_image', image_url: part.image_url, detail: part.detail || 'auto' };
  }
  if (part?.type === 'input_file' && typeof part.file_data === 'string') {
    return { type: 'input_file', filename: String(part.filename || 'document.pdf'), file_data: part.file_data, detail: part.detail || 'auto' };
  }
  throw new Error('Format input OpenAI tidak dikenali.');
}

export async function createStructuredResponse(options: StructuredResponseOptions) {
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + options.apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: options.model,
      instructions: options.instructions,
      input: [{ role: 'user', content: options.content.map(toOpenAIContentPart) }],
      text: { format: { type: 'json_schema', name: options.schemaName || 'structured_response', strict: true, schema: strictSchema(options.schema) } },
      max_output_tokens: options.maxOutputTokens ?? 8192,
      store: false,
    }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error: any = new Error(payload?.error?.message || ('OpenAI API request failed (' + response.status + ').'));
    error.status = response.status;
    error.code = payload?.error?.code || payload?.error?.type;
    throw error;
  }
  const outputText = typeof payload?.output_text === 'string' ? payload.output_text : '';
  const text = outputText || (payload?.output || [])
    .flatMap((item: any) => item.content || [])
    .filter((part: any) => part.type === 'output_text' || part.type === 'text')
    .map((part: any) => part.text || '')
    .join('');
  if (!text) {
    const reason = payload?.error?.message || payload?.status || 'OpenAI did not return structured text.';
    const error: any = new Error(String(reason));
    error.status = 502;
    throw error;
  }
  return { text, usage: payload.usage || null };
}

export function parseJsonOutput(text: string) {
  const cleaned = String(text || '').trim();
  try { return JSON.parse(cleaned); } catch {}
  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  if (first >= 0 && last > first) return JSON.parse(cleaned.slice(first, last + 1));
  throw new Error('OpenAI returned invalid JSON.');
}