type StructuredResponseOptions = {
  apiKey: string;
  model: string;
  instructions: string;
  content: any[];
  schemaName: string;
  schema: any;
  maxOutputTokens?: number;
};

function strictSchema(schema: any): any {
  const result = { ...schema };
  if (result.type === 'object' && result.properties) {
    result.additionalProperties = false;
    result.required = Object.keys(result.properties);
    result.properties = Object.fromEntries(
      Object.entries(result.properties).map(([key, value]) => [key, strictSchema(value)])
    );
  }
  if (result.type === 'array' && result.items) result.items = strictSchema(result.items);
  if (Array.isArray(result.anyOf)) result.anyOf = result.anyOf.map(strictSchema);
  return result;
}

export async function createStructuredResponse(options: StructuredResponseOptions) {
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${options.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: options.model,
      instructions: options.instructions,
      input: [{ role: 'user', content: options.content }],
      text: {
        format: {
          type: 'json_schema',
          name: options.schemaName,
          strict: true,
          schema: strictSchema(options.schema),
        },
      },
      max_output_tokens: options.maxOutputTokens ?? 8192,
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error: any = new Error(payload?.error?.message || `OpenAI request failed (${response.status}).`);
    error.status = response.status;
    error.code = payload?.error?.code;
    throw error;
  }

  const text = typeof payload.output_text === 'string'
    ? payload.output_text
    : (payload.output || [])
      .filter((item: any) => item.type === 'message')
      .flatMap((item: any) => item.content || [])
      .filter((item: any) => item.type === 'output_text')
      .map((item: any) => item.text || '')
      .join('');

  if (!text) {
    const error: any = new Error(payload?.incomplete_details?.reason || 'OpenAI tidak menghasilkan output.');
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
  throw new Error('OpenAI mengembalikan JSON yang tidak valid.');
}
