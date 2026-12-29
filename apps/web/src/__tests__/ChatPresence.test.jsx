import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ChatHeader } from '../components/chat/ChatHeader';
import { formatLastSeen } from '../lib/formatters.js';

const conversation = { id: 'direct-1', type: 'direct' };
const peer = { id: 'peer', displayName: 'Test peer' };

describe('Presence text is based on actual server visibility', () => {
  it('shows online only for an explicit online snapshot, not a recent timestamp', () => {
    const { rerender } = render(<ChatHeader conversation={conversation} recipient={{ ...peer, status: 'online', lastSeen: null }} />);
    expect(screen.getByText('Online')).toBeVisible();
    rerender(<ChatHeader conversation={conversation} recipient={{ ...peer, status: 'offline', lastSeen: new Date().toISOString() }} />);
    expect(screen.queryByText('Online')).not.toBeInTheDocument();
    expect(screen.getByText('Last seen just now')).toBeVisible();
    rerender(<ChatHeader conversation={conversation} recipient={{ ...peer, status: null, lastSeen: new Date().toISOString() }} />);
    expect(screen.queryByText('Online')).not.toBeInTheDocument();
    expect(screen.getByText('Last seen just now')).toBeVisible();
    expect(screen.queryByTitle('Status: online')).not.toBeInTheDocument();
  });

  it('does not display a guessed presence when timestamp and status are unavailable', () => {
    render(<ChatHeader conversation={conversation} recipient={{ ...peer, status: null, lastSeen: null }} />);
    expect(screen.getByRole('heading', { name: 'Test peer' })).toBeVisible();
    expect(screen.queryByText('Online')).not.toBeInTheDocument();
    expect(screen.queryByText(/Last seen/)).not.toBeInTheDocument();
    expect(screen.queryByTitle(/Status:/)).not.toBeInTheDocument();
  });

  it('handles elapsed time, invalid dates and small clock differences', () => {
    const now = Date.parse('2026-12-29T22:00:00Z');
    expect(formatLastSeen('2026-12-29T21:59:58Z', now)).toBe('Last seen just now');
    expect(formatLastSeen('2026-12-29T21:57:58Z', now)).toBe('Last seen 2m ago');
    expect(formatLastSeen('2026-12-29T19:00:00Z', now)).toBe('Last seen 3h ago');
    expect(formatLastSeen('2026-12-29T22:00:03Z', now)).toBe('Last seen just now');
    expect(formatLastSeen('invalid', now)).toBeNull();
    expect(formatLastSeen(null, now)).toBeNull();
  });
});
