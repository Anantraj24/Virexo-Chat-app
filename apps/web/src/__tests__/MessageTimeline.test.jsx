import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MessageList } from '../components/chat/MessageList';

describe('message timeline', () => {
  it('never fills an empty thread with invented messages or dates', () => {
    render(<MessageList messages={[]} />);
    expect(screen.getByText('No messages yet. Say hello.')).toBeInTheDocument();
    expect(screen.queryByText(/Matthew Anderson|Jun 20|tokenized/)).not.toBeInTheDocument();
  });

  it('offers message actions only after the server confirms the canonical message', () => {
    const currentUser = { id: 'actor', username: 'actor' };
    const message = { id: 'temp-send-key', senderId: currentUser.id, content: 'Pending bookmark',
      createdAt: '2026-12-30T00:00:00Z', status: 'sending' };
    const onSave = vi.fn();
    const { rerender } = render(<MessageList messages={[message]} currentUser={currentUser} formatTime={() => '00:00'} onSave={onSave} />);
    expect(screen.getByText('Pending bookmark')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Message actions' })).not.toBeInTheDocument();
    rerender(<MessageList messages={[{ ...message, id: 'queued-send-key', status: 'queued' }]} currentUser={currentUser} formatTime={() => '00:00'} onSave={onSave} />);
    expect(screen.queryByRole('button', { name: 'Message actions' })).not.toBeInTheDocument();
    rerender(<MessageList messages={[{ ...message, id: 'canonical-id', status: 'sent' }]} currentUser={currentUser} formatTime={() => '00:00'} onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Message actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save message' }));
    expect(onSave).toHaveBeenCalledExactlyOnceWith('canonical-id');
  });

  it('only offers a history load when one is available', () => {
    const { rerender } = render(<MessageList messages={[]} pagination={{ hasNextPage: false }} />);
    expect(screen.queryByRole('button', { name: 'Load earlier messages' })).not.toBeInTheDocument();
    rerender(<MessageList messages={[]} pagination={{ hasNextPage: true }} />);
    expect(screen.getByRole('button', { name: 'Load earlier messages' })).toBeInTheDocument();
  });
});
