import { describe, expect, it } from 'vitest';

import { createSessionModelChangeNotifier } from './modelChangeNotice';

function createHarness(catalog: unknown = null) {
  const events: { message: string }[] = [];
  const notifier = createSessionModelChangeNotifier({
    sendSessionEvent: (event) => events.push(event),
    readPublishedCatalog: () => catalog,
  });
  return { notifier, events, messages: () => events.map(({ message }) => message) };
}

describe('createSessionModelChangeNotifier', () => {
  it('names both models, taking labels from the catalog', () => {
    const { notifier, events } = createHarness([{ id: 'a', name: 'Model A' }, { id: 'b', name: 'Model B' }]);
    notifier.arm();
    notifier.observe('a');
    notifier.observe('b');
    expect(events).toEqual([{
      type: 'message',
      message: 'Model changed to Model B',
      sessionModelChangeV1: {
        v: 1, fromModelId: 'a', fromLabel: 'Model A', toModelId: 'b', toLabel: 'Model B',
      },
    }]);
  });

  it('announces a model changed while the session was stopped, whichever order start reports it', () => {
    const before = createHarness();
    before.notifier.observe('b');
    before.notifier.arm('a');
    expect(before.messages()).toEqual(['Model changed to b']);

    const after = createHarness();
    after.notifier.arm('a');
    after.notifier.observe('b');
    expect(after.messages()).toEqual(['Model changed to b']);
  });

  it('is silent when a session resumes on the model it last used, and for a fresh session', () => {
    const resumed = createHarness();
    resumed.notifier.observe('a');
    resumed.notifier.arm('a');
    resumed.notifier.observe('a');
    expect(resumed.messages()).toEqual([]);

    const fresh = createHarness();
    fresh.notifier.observe('provider-default');
    fresh.notifier.observe('startup-override');
    fresh.notifier.arm();
    expect(fresh.messages()).toEqual([]);
  });

  it('stays silent once for a switch its caller announces itself, then announces later switches', () => {
    const { notifier, messages } = createHarness();
    notifier.observe('retired');
    notifier.arm();
    notifier.expectSilentSwitch('fresh');
    notifier.observe('fresh');
    expect(messages()).toEqual([]);
    notifier.observe('other');
    notifier.observe('fresh');
    expect(messages()).toEqual(['Model changed to other', 'Model changed to fresh']);
  });

  it('clears an expectation the caller abandons', () => {
    const { notifier, messages } = createHarness();
    notifier.observe('a');
    notifier.arm();
    notifier.expectSilentSwitch('b');
    notifier.expectSilentSwitch(null);
    notifier.observe('b');
    expect(messages()).toEqual(['Model changed to b']);
  });
});
