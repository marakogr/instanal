// Pure helpers: no cookies, request bodies or message text in the result report.
export function threadRoute(raw) {
  try {
    const url = new URL(raw, 'https://www.instagram.com');
    if (url.origin !== 'https://www.instagram.com') return null;
    const match = /^\/direct\/t\/(\d+)\/?$/.exec(url.pathname);
    return match ? `/direct/t/${match[1]}/` : null;
  } catch {
    return null;
  }
}

export function historyPage(body) {
  let value;
  try {
    value = JSON.parse(body.replace(/^for\s*\(;;\);\s*/, ''));
  } catch {
    return null;
  }
  const thread = value?.data?.get_slide_thread_nullable?.as_ig_direct_thread
    ?? value?.data?.fetch__SlideThread?.as_ig_direct_thread;
  if (typeof thread?.id !== 'string' || !Array.isArray(thread.slide_messages?.edges)) return null;
  const messages = thread.slide_messages.edges.map((edge) => edge.node).filter(Boolean);
  const timestamps = messages.map((node) => Number(node.timestamp_ms))
    .filter((time) => Number.isSafeInteger(time) && time > 0);
  return {
    id: thread.id,
    ids: messages.map((node) => node.id).filter((id) => typeof id === 'string'),
    messageIds: messages.filter((node) => node.content?.__typename !== 'SlideMessageAdminText')
      .map((node) => node.id).filter((id) => typeof id === 'string'),
    oldest: timestamps.length ? Math.min(...timestamps) : null,
    newest: timestamps.length ? Math.max(...timestamps) : null,
    hasNext: thread.slide_messages.page_info?.has_next_page,
  };
}

export function validateSelection(selection) {
  if (!selection || !Array.isArray(selection.targets) || selection.targets.length === 0
    || selection.targets.length !== 1 || selection.targets.some((target) => !validTarget(target))
    || new Set(selection.targets.map(targetKey)).size !== selection.targets.length
    || !Number.isSafeInteger(selection.from_ms) || !Number.isSafeInteger(selection.until_ms)
    || selection.from_ms < 0 || selection.until_ms <= selection.from_ms) {
    throw new Error('Invalid history selection');
  }
  return selection;
}

export function targetKey(target) {
  return target.source_id ? `source:${target.source_id}` : target.route;
}

function validTarget(target) {
  if (!target || typeof target.name !== 'string' || !target.name.trim() || target.name.length > 1024) return false;
  if (target.route != null && threadRoute(target.route) !== target.route) return false;
  if (target.source_id != null && (typeof target.source_id !== 'string' || !target.source_id || target.source_id.length > 512)) return false;
  if (target.username != null && (typeof target.username !== 'string' || target.username.length > 256)) return false;
  return Boolean(target.route || target.source_id);
}

export function stopReason(state, fromMs) {
  if (state.oldest !== null && state.oldest < fromMs) return 'date_reached';
  if (state.endConfirmed) return 'history_start';
  return null;
}

export function isOlderRequest(postData) {
  try {
    const variables = JSON.parse(new URLSearchParams(postData).get('variables'));
    return Boolean(variables?.after && variables?.first && !variables?.before && !variables?.last);
  } catch {
    return false;
  }
}
