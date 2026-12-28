import { describe, expect, it } from 'vitest';
import { SOCKET_EVENTS, parseConversationId, parseDeliveryPayload } from '@virexo/shared';
import examples from '../../../../packages/shared/contracts/socket-v1.examples.json' with { type: 'json' };

const roomEvents = [SOCKET_EVENTS.JOIN_CONVERSATION, SOCKET_EVENTS.LEAVE_CONVERSATION];
const options = (event) => ({ allowLegacyString: roomEvents.includes(event) });

describe('socket-v1 examples', () => {
  it.each(examples.room)('parses $event from the shared fixture', ({ event, payload, conversationId }) => {
    expect(parseConversationId(payload, options(event))).toBe(conversationId);
  });

  it.each(examples.invalidRoom)('rejects an invalid $event payload', ({ event, payload }) => {
    expect(parseConversationId(payload, options(event))).toBeNull();
  });

  it.each(examples.delivery)('validates optional delivery IDs in %j', ({ payload, expected }) => {
    expect(parseDeliveryPayload(payload)).toEqual(expected);
  });

  it('rejects out-of-range identifiers rather than coercing fields', () => {
    expect(parseConversationId({ conversationId: 3 })).toBeNull();
    expect(parseConversationId({ conversationId: 'x'.repeat(129) })).toBeNull();
    expect(parseConversationId({ conversationId: 'chat\n' })).toBeNull();
  });
});
