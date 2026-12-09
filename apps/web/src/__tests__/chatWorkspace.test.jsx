import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ConversationList } from '../components/chat/ConversationList';
import { MessageComposer } from '../components/chat/MessageComposer';
import { MessageList } from '../components/chat/MessageList';

describe('chat workspace', () => {
  it('shows no fake content and lets a first-time user start a chat', () => {
    const onNewChat = vi.fn();
    render(<MemoryRouter><ConversationList onNewChat={onNewChat} /></MemoryRouter>);
    expect(screen.getByText('No conversations yet.')).toBeInTheDocument();
    expect(screen.queryByText('Matthew Anderson')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start a chat' }));
    expect(onNewChat).toHaveBeenCalledTimes(1);
  });

  it('filters actual chats by conversation type', () => {
    render(<MemoryRouter><ConversationList
      currentUserId="me"
      conversations={[
        { id: 'a', type: 'direct', members: [{ userId: 'me' }, { user: { id: 'them', displayName: 'Aisha' } }] },
        { id: 'b', type: 'group', name: 'Project team' },
      ]}
    /></MemoryRouter>);
    expect(screen.getByText('Aisha')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Groups' }));
    expect(screen.queryByText('Aisha')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Project team/ })).toHaveAttribute('href', '/channels/b');
  });

  it('renders a true empty message history with the right pagination contract', () => {
    const onLoadEarlier = vi.fn();
    render(<MessageList messages={[]} pagination={{ hasNextPage: true }} onLoadEarlier={onLoadEarlier} />);
    expect(screen.getByRole('heading', { name: 'No messages yet' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load earlier messages' }));
    expect(onLoadEarlier).toHaveBeenCalledTimes(1);
  });

  it('lets users retry an initial message history failure', () => {
    const onRetry = vi.fn();
    render(<MessageList messages={[]} loadError="Offline" onRetry={onRetry} />);
    expect(screen.getByText('Offline')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('does not send while attachments are still uploading', () => {
    const onSend = vi.fn();
    render(<MessageComposer inputText="Hello" onInputChange={vi.fn()} onSend={onSend} pendingAttachments={[
      { clientId: 'upload-1', file: { name: 'plan.pdf' }, uploading: true, progress: 40 },
    ]} />);
    expect(screen.getByRole('status')).toHaveTextContent('Uploading 40%');
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
    expect(onSend).not.toHaveBeenCalled();
  });

  it('uses the edit flow instead of creating a new message', () => {
    const onSubmitEdit = vi.fn();
    const onSend = vi.fn();
    render(<MessageComposer inputText="Updated draft" onInputChange={vi.fn()} onSend={onSend}
      editingMessage={{ id: 'edit-1', content: 'Earlier draft' }} onSubmitEdit={onSubmitEdit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save edit' }));
    expect(onSend).not.toHaveBeenCalled();
    expect(onSubmitEdit).toHaveBeenCalledWith('edit-1', 'Updated draft');
  });
});
