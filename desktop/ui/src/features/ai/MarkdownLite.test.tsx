import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { MarkdownLite } from './MarkdownLite';

afterEach(cleanup);

it('renders headings, lists, emphasis and safe links', () => {
  render(
    <MarkdownLite
      text={
        '## Наблюдения\n\n- **Отправок** больше\n- Реакции: `🔥`\n\n1. Первое\n2. Второе\n\n[источник](https://example.com)'
      }
    />,
  );
  expect(screen.getByRole('heading', { name: 'Наблюдения' })).toBeTruthy();
  expect(screen.getAllByRole('list')).toHaveLength(2);
  expect(screen.getByText('Отправок').tagName).toBe('STRONG');
  expect(screen.getByText('🔥').tagName).toBe('CODE');
  const link = screen.getByRole('link', { name: 'источник' });
  expect(link.getAttribute('href')).toBe('https://example.com');
  expect(link.getAttribute('rel')).toContain('noreferrer');
});

it('never interprets raw HTML from the provider', () => {
  render(
    <MarkdownLite text={'<img src=x onerror=alert(1)>\n<script>x</script>'} />,
  );
  expect(document.querySelector('img')).toBeNull();
  expect(document.querySelector('script')).toBeNull();
  expect(screen.getByText(/<script>/)).toBeTruthy();
});

it('rejects non-http links', () => {
  render(<MarkdownLite text={'[bad](javascript:alert(1))'} />);
  expect(screen.queryByRole('link')).toBeNull();
});
