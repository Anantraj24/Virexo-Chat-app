import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ConversationList } from '../components/chat/ConversationList';

function inbox(props = {}) {
  return render(<MemoryRouter><ConversationList currentUserId="ana" onNewChat={() => {}} onNewGroup={() => {}} {...props} /></MemoryRouter>);
}

describe('conversation inbox', () => {
  it('shows an empty state rather than sample conversations', () => {
    inbox();
    expect(screen.getByText('No chats yet. Start a conversation.')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Conversations' })).not.toHaveTextContent('Matthew');
  });

  it('filters actual conversations and only links to their real routes', () => {
    inbox({ conversations: [
      { id: 'real-dm', type: 'direct', members: [{ user: { id: 'ana', username: 'ana' } }, { user: { id: 'ria', displayName: 'Ria' } }] },
      { id: 'study', type: 'group', name: 'Study group' },
    ] });
    expect(screen.getByRole('link', { name: /Ria/ })).toHaveAttribute('href', '/dms/real-dm');
    fireEvent.click(screen.getByRole('button', { name: 'Groups' }));
    expect(screen.queryByRole('link', { name: /Ria/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Study group/ })).toHaveAttribute('href', '/channels/study');
  });

  it('exposes a retry on load failure', () => {
    const retry = vi.fn();
    inbox({ error: true, onRetry: retry });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
