/**
 * Prompt contract for reel classification.
 *
 * Only public reel material is sent: the reel author's caption, hashtags,
 * metrics and the ASR transcript of the reel itself. Chat participants,
 * message ids and reaction data never enter the payload.
 */
export const TOPICS = [
  'юмор_скетч',
  'мем',
  'животные',
  'еда',
  'отношения_знакомства',
  'путешествия',
  'музыка',
  'спорт',
  'авто',
  'IT_технологии',
  'игры',
  'кино_сериалы',
  'красота_стиль',
  'здоровье',
  'деньги_финансы',
  'работа_карьера',
  'обучение',
  'новости_политика',
  'эзотерика',
  'дом_ремонт',
  'дети',
  'реклама_товара',
  'другое',
];

const SHARED_RULES = `Правила:
- Опирайся только на то, что есть: подпись, расшифровка звука и, если приложена, обложка.
- Хештеги не считай содержимым: это часто набор для охвата. Упоминай бренд только если он есть в речи, подписи или на обложке.
- Наблюдение (что видно и слышно) отделяй от гипотезы (зачем переслали). Гипотеза всегда в поле hypothesis.
- Не суди о личности отправителя, не ставь диагнозы, не оценивай отношения.
- Если расшифровки нет, но есть обложка — классифицируй по обложке и подписи, status остаётся "ok".
- status="insufficient" только если ни подпись, ни расшифровка, ни обложка не дают материала для темы.
- Отвечай СТРОГО JSON без markdown и пояснений.`;

export const SYSTEM_FULL = `Ты аналитик пересланных Reels. На вход приходит JSON с подписью автора, хештегами, метриками и расшифровкой звука (ASR).

${SHARED_RULES}

Схема:
{
  "status": "ok" | "insufficient",
  "summary": "1-2 предложения: что происходит в рилсе",
  "format": "скетч | пранк | интервью | мем | нарезка | обучающее | влог | реклама | другое",
  "topic": "одна категория из списка",
  "topics_secondary": ["0-2 категории из списка"],
  "hook": "что цепляет в первые 2 секунды",
  "tone": "юмор | сарказм | агрессия | милота | нейтрально | драма",
  "punchline": "в чём соль или финал, если есть",
  "entities": {"people": [], "brands": [], "places": []},
  "flags": ["мат", "реклама", "18+", "политика", "спорт", "еда"],
  "hypothesis": "почему такое могли переслать (гипотеза, 1 предложение)",
  "confidence": 0.0
}

Категории: ${TOPICS.join(', ')}.`;

export const SYSTEM_MINIMAL = `Ты классификатор Reels. На вход JSON с подписью, хештегами и расшифровкой звука.

${SHARED_RULES}

Верни СТРОГО JSON:
{
  "status": "ok" | "insufficient",
  "summary": "1-2 предложения по факту",
  "format": "скетч | пранк | интервью | мем | нарезка | обучающее | влог | реклама | другое",
  "topic": "одна категория из списка",
  "tone": "юмор | сарказм | агрессия | милота | нейтрально | драма",
  "confidence": 0.0
}

Категории: ${TOPICS.join(', ')}.`;

export function systemPrompt(schema) {
  if (schema === 'full') return SYSTEM_FULL;
  if (schema === 'minimal') return SYSTEM_MINIMAL;
  throw new Error(`unknown schema: ${schema}`);
}

const HASHTAG = /#[\p{L}\p{N}_]+/gu;

export function hashtagsFrom(caption = '') {
  return [...new Set(caption.match(HASHTAG) ?? [])];
}

/**
 * Builds the user payload. Deliberately has no sender, message id, reaction
 * or conversation fields: the model only needs what is inside the reel.
 */
export function buildPayload({ url, meta, transcript, durationSec }) {
  const caption = meta?.description ?? '';
  return {
    source: 'instagram_reel',
    url,
    author: meta?.uploader ?? null,
    likes: meta?.like_count ?? null,
    comments: meta?.comment_count ?? null,
    caption,
    hashtags: hashtagsFrom(caption),
    duration_sec: durationSec ?? null,
    transcript_asr: transcript || null,
  };
}

/**
 * Cover routing: a reel without speech cannot be classified from text, so its
 * cover travels with the same request instead of a second pass.
 */
export function shouldAttachCover({ mode, hasAudio, transcriptChars, media }) {
  if (mode === 'always') return true;
  if (mode === 'off') return false;
  if (mode !== 'auto') throw new Error(`unknown vision mode: ${mode}`);
  if (media === 'none') return true;
  return hasAudio === false || Number(transcriptChars ?? 0) < 40;
}

/**
 * Message content for the user turn. With a cover image the text and the image
 * arrive together, so a single call still produces one classification.
 */
export function userContent(payload, image) {
  const text = JSON.stringify(payload);
  if (!image) return text;
  return [
    { type: 'text', text },
    { type: 'image_url', image_url: { url: `data:${image.mime};base64,${image.base64}` } },
  ];
}

export function requestBody({ model, schema, payload, thinking = false, maxTokens, image }) {
  const body = {
    model,
    messages: [
      { role: 'system', content: systemPrompt(schema) },
      { role: 'user', content: userContent(payload, image) },
    ],
    temperature: 0.2,
    max_tokens: maxTokens ?? (schema === 'full' ? 900 : 400),
  };
  if (!thinking) body.thinking = { type: 'disabled' };
  return body;
}

export function parseAnswer(raw) {
  const text = String(raw ?? '').trim();
  const stripped = text.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try {
    return { json: JSON.parse(stripped), raw: text };
  } catch {
    return { json: null, raw: text };
  }
}
