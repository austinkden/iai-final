export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export const GEMINI_ERROR_CODES = Object.freeze({
  MISSING_API_KEY: 'MISSING_API_KEY',
  INVALID_API_KEY: 'INVALID_API_KEY',
  RATE_LIMITED: 'RATE_LIMITED',
  SAFETY_BLOCKED: 'SAFETY_BLOCKED',
  INVALID_JSON_RESPONSE: 'INVALID_JSON_RESPONSE',
  NETWORK_ERROR: 'NETWORK_ERROR',
  ABORTED: 'ABORTED',
  REQUEST_FAILED: 'REQUEST_FAILED',
});

const SAFETY_FINISH_REASONS = new Set([
  'SAFETY',
  'RECITATION',
  'PROHIBITED_CONTENT',
  'BLOCKLIST',
  'SPII',
]);

export class GeminiApiError extends Error {
  constructor(code, message, { status = null, details = null, cause = undefined } = {}) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = 'GeminiApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function parseModelJson(text) {
  try {
    return JSON.parse(text);
  } catch (primaryErr) {
    const fencedMatch = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fencedMatch) {
      return JSON.parse(fencedMatch[1]);
    }
    throw primaryErr;
  }
}

export class GeminiClient {
  constructor({ apiKey = '', fetchImpl = globalThis.fetch, model = DEFAULT_GEMINI_MODEL } = {}) {
    this.apiKey = typeof apiKey === 'string' ? apiKey.trim() : '';
    this.model = typeof model === 'string' && model.trim() ? model.trim() : DEFAULT_GEMINI_MODEL;
    this.fetchImpl =
      fetchImpl === globalThis.fetch && typeof globalThis.fetch === 'function'
        ? globalThis.fetch.bind(globalThis)
        : fetchImpl;
  }

  setApiKey(apiKey) {
    this.apiKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  }

  getEndpointUrl() {
    return `${GEMINI_API_BASE}/${encodeURIComponent(this.model)}:generateContent`;
  }

  async generateContent({
    systemInstruction,
    userPrompt,
    responseSchema,
    temperature = 0.2,
    thinkingLevel = 'minimal',
    signal,
  } = {}) {
    if (signal?.aborted) {
      throw new GeminiApiError(GEMINI_ERROR_CODES.ABORTED, 'Gemini API request was aborted.', {
        cause: signal.reason,
      });
    }

    if (!this.apiKey) {
      throw new GeminiApiError(GEMINI_ERROR_CODES.MISSING_API_KEY, 'Gemini API key is required.');
    }

    if (typeof this.fetchImpl !== 'function') {
      throw new GeminiApiError(GEMINI_ERROR_CODES.NETWORK_ERROR, 'No fetch implementation available.');
    }

    const url = this.getEndpointUrl();
    const headers = {
      'Content-Type': 'application/json',
      'x-goog-api-key': this.apiKey,
    };

    const body = {
      ...(typeof systemInstruction === 'string' && systemInstruction.trim()
        ? { systemInstruction: { parts: [{ text: systemInstruction }] } }
        : {}),
      contents: [
        {
          role: 'user',
          parts: [{ text: String(userPrompt ?? '') }],
        },
      ],
      generationConfig: {
        temperature,
        responseMimeType: 'application/json',
        ...(responseSchema != null ? { responseSchema } : {}),
        thinkingConfig: { thinkingLevel },
      },
    };

    let response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) {
        throw new GeminiApiError(GEMINI_ERROR_CODES.ABORTED, 'Gemini API request was aborted.', {
          cause: err,
        });
      }
      throw new GeminiApiError(
        GEMINI_ERROR_CODES.NETWORK_ERROR,
        err?.message || 'Network request to Gemini API failed.',
        { cause: err },
      );
    }

    let data = null;
    let rawText = null;
    let envelopeParseError = null;

    try {
      if (typeof response?.text === 'function') {
        rawText = await response.text();
        if (rawText) {
          try {
            data = JSON.parse(rawText);
          } catch (parseErr) {
            envelopeParseError = parseErr;
          }
        }
      } else if (typeof response?.json === 'function') {
        try {
          data = await response.json();
        } catch (parseErr) {
          envelopeParseError = parseErr;
        }
      }
    } catch (readErr) {
      if (readErr?.name === 'AbortError' || signal?.aborted) {
        throw new GeminiApiError(GEMINI_ERROR_CODES.ABORTED, 'Gemini API request was aborted.', {
          cause: readErr,
        });
      }
      throw new GeminiApiError(
        GEMINI_ERROR_CODES.NETWORK_ERROR,
        readErr?.message || 'Failed to read Gemini API response.',
        { status: response?.status ?? null, cause: readErr },
      );
    }

    if (!response.ok) {
      const apiError = data?.error ?? null;
      const apiMessage =
        typeof apiError?.message === 'string' && apiError.message.trim()
          ? apiError.message.trim()
          : null;

      const looksLikeKeyError =
        response.status === 401 ||
        response.status === 403 ||
        /api[ _-]?key|API_KEY_INVALID|credential|unauthori[sz]ed|permission/i.test(apiMessage || '');
      if (response.status === 400 && !looksLikeKeyError) {
        throw new GeminiApiError(
          GEMINI_ERROR_CODES.REQUEST_FAILED,
          apiMessage || 'Gemini API rejected the request (HTTP 400).',
          { status: 400, details: apiError ?? data ?? rawText },
        );
      }
      if (looksLikeKeyError) {
        throw new GeminiApiError(
          GEMINI_ERROR_CODES.INVALID_API_KEY,
          apiMessage || `Invalid or unauthorized Gemini API key (HTTP ${response.status}).`,
          {
            status: response.status,
            details: apiError ?? data ?? rawText,
          },
        );
      }

      if (response.status === 429) {
        const retryAfter = response.headers?.get?.('Retry-After') ?? null;
        throw new GeminiApiError(
          GEMINI_ERROR_CODES.RATE_LIMITED,
          apiMessage || 'Gemini API rate limit exceeded. Please wait and retry.',
          {
            status: 429,
            details: {
              error: apiError ?? data ?? rawText,
              retryAfter,
            },
          },
        );
      }

      throw new GeminiApiError(
        GEMINI_ERROR_CODES.NETWORK_ERROR,
        apiMessage || `Gemini API request failed with HTTP ${response.status}.`,
        {
          status: response.status,
          details: apiError ?? data ?? rawText,
        },
      );
    }

    if (envelopeParseError || !data || typeof data !== 'object') {
      throw new GeminiApiError(
        GEMINI_ERROR_CODES.INVALID_JSON_RESPONSE,
        'Gemini API returned invalid JSON envelope.',
        {
          status: response.status,
          details: { rawText },
          cause: envelopeParseError ?? undefined,
        },
      );
    }

    if (data.promptFeedback?.blockReason) {
      throw new GeminiApiError(
        GEMINI_ERROR_CODES.SAFETY_BLOCKED,
        `Request blocked by Gemini safety policy: ${data.promptFeedback.blockReason}.`,
        {
          status: response.status,
          details: data.promptFeedback,
        },
      );
    }

    const candidate = data.candidates?.[0];
    if (!candidate) {
      throw new GeminiApiError(
        GEMINI_ERROR_CODES.INVALID_JSON_RESPONSE,
        'Gemini API returned no candidates.',
        {
          status: response.status,
          details: data,
        },
      );
    }

    if (SAFETY_FINISH_REASONS.has(candidate.finishReason)) {
      throw new GeminiApiError(
        GEMINI_ERROR_CODES.SAFETY_BLOCKED,
        `Response blocked by Gemini safety policy: ${candidate.finishReason}.`,
        {
          status: response.status,
          details: candidate,
        },
      );
    }

    const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
    const text = parts
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('')
      .trim();

    if (!text) {
      throw new GeminiApiError(
        GEMINI_ERROR_CODES.INVALID_JSON_RESPONSE,
        'Gemini API candidate contained empty text.',
        {
          status: response.status,
          details: candidate,
        },
      );
    }

    try {
      return parseModelJson(text);
    } catch (jsonErr) {
      throw new GeminiApiError(
        GEMINI_ERROR_CODES.INVALID_JSON_RESPONSE,
        'Gemini API model output was not valid JSON.',
        {
          status: response.status,
          details: { text },
          cause: jsonErr,
        },
      );
    }
  }
}
