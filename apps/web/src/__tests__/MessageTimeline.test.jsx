import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MessageList } from '../components/chat/MessageList';

describe('message timeline', () => {
  it('never fills an empty thread with invented messages or dates', () => {
    render(<MessageList messages={[]} />);
    expect(screen.getByText('No messages yet. Say hello.')).toBeInTheDocument();
    expect(screen.queryByText(/Matthew Anderson|Jun 20|tokenized/)).not.toBeInTheDocument();
  });

  it('only offers a history load when one is available', () => {
    const { rerender } = render(<MessageList messages={[]} pagination={{ hasNextPage: false }} />);
    expect(screen.queryByRole('button', { name: 'Load earlier messages' })).not.toBeInTheDocument();
    rerender(<MessageList messages={[]} pagination={{ hasNextPage: true }} />);
    expect(screen.getByRole('button', { name: 'Load earlier messages' })).toBeInTheDocument();
  });
});
