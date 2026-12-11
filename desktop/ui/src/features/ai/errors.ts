export function aiErrorText(code: unknown): string {
  const [head, ...rest] = String(code).split(':');
  const detail = rest.join(':').trim();
  let message: string;
  switch (head) {
    case 'ai_disabled':
      message = 'ИИ-анализ выключен в настройках.';
      break;
    case 'ai_not_configured':
      message = 'Не подключён провайдер или не сохранён ключ.';
      break;
    case 'ai_unauthorized':
      message = 'Провайдер отклонил ключ (401/403). Проверьте доступ и модель.';
      break;
    case 'ai_rate_limited':
      message = 'Провайдер ограничил запросы. Повторите позже.';
      break;
    case 'ai_timeout':
      message = 'Провайдер не ответил за 60 секунд.';
      break;
    case 'ai_network':
      message = 'Не удалось связаться с провайдером. Проверьте сеть.';
      break;
    case 'ai_provider_unavailable':
      message = 'Провайдер временно недоступен (5xx).';
      break;
    case 'ai_invalid_response':
      message = 'Провайдер вернул пустой или неподдерживаемый ответ.';
      break;
    case 'ai_truncated':
      message =
        'Ответ оборвался по лимиту токенов. Попробуйте другую модель или повторите.';
      break;
    case 'ai_refused':
      message = 'Провайдер отказался отвечать.';
      break;
    case 'ai_filtered':
      message = 'Ответ остановлен фильтром провайдера.';
      break;
    default:
      message = 'Анализ не выполнен.';
  }
  return detail ? `${message} (${detail})` : message;
}
