import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type Capability, expectedRoute, parseChannels, parseContact, type Recipient, type RcsState, UNKNOWN_RECIPIENT } from '../src/capability.ts';
import type { ChannelMode } from '../src/compose.ts';

// The shape of GET /v3/channels `data`: sms is a list of markets, whatsapp and rcs are objects or null.
const market = (status: string) => ({ country: 'US', number_type: 'TEN_DLC', numbers: [{ sender_value: '+12125550100', area_code: '212', status: 'ACTIVE' }], status, compliance: {} });

describe('parseChannels', () => {
  test('rcs null means the account has no RCS agent', () => {
    const found = parseChannels({ customer_id: 'c', sms: [market('ACTIVE')], whatsapp: null, rcs: null });
    assert.deepEqual(found.rcs, { state: 'missing', status: null, reasonCode: null, reason: null, displayName: null, agentId: null });
    assert.deepEqual(found.sms, { active: 1, total: 1 });
    assert.equal(found.whatsapp, null);
  });

  test('an absent rcs key is missing as well', () => {
    assert.equal(parseChannels({ sms: [] }).rcs.state, 'missing');
  });

  test('ACTIVE', () => {
    const found = parseChannels({ sms: [], rcs: { id: 'c87b77eb', status: 'ACTIVE', reason_code: null, reason: null, display_name: 'Harbor Coffee Roasters' } });
    assert.deepEqual(found.rcs, { state: 'active', status: 'ACTIVE', reasonCode: null, reason: null, displayName: 'Harbor Coffee Roasters', agentId: 'c87b77eb' });
  });

  test('PENDING_REVIEW', () => {
    const found = parseChannels({ rcs: { status: 'PENDING_REVIEW' } });
    assert.equal(found.rcs.state, 'pending');
    assert.equal(found.rcs.status, 'PENDING_REVIEW');
  });

  test('PROVISIONING with CHANNEL_011 and its reason', () => {
    const found = parseChannels({ sms: [], whatsapp: null, rcs: { id: 'c87b77eb', status: 'PROVISIONING', reason_code: 'CHANNEL_011', reason: 'This channel is being set up', display_name: 'Example Retail' } });
    assert.equal(found.rcs.state, 'provisioning');
    assert.equal(found.rcs.reasonCode, 'CHANNEL_011');
    assert.equal(found.rcs.reason, 'This channel is being set up');
    assert.equal(found.rcs.displayName, 'Example Retail');
  });

  test('ACTION_NEEDED', () => {
    assert.equal(parseChannels({ rcs: { status: 'ACTION_NEEDED', reason_code: 'CHANNEL_012', reason: 'Add a privacy policy' } }).rcs.state, 'action-needed');
  });

  test('the status is read in any case', () => {
    assert.equal(parseChannels({ rcs: { status: 'active' } }).rcs.state, 'active');
    assert.equal(parseChannels({ rcs: { status: ' Active ' } }).rcs.status, 'ACTIVE');
  });

  test('an unknown status is unknown, which cannot send', () => {
    const found = parseChannels({ rcs: { status: 'SUSPENDED' } });
    assert.equal(found.rcs.state, 'unknown');
    assert.equal(found.rcs.status, 'SUSPENDED');
  });

  test('an rcs object without a status is unknown, not missing', () => {
    assert.equal(parseChannels({ rcs: {} }).rcs.state, 'unknown');
    assert.equal(parseChannels({ rcs: { status: 5 } }).rcs.state, 'unknown');
  });

  test('sms markets: only ACTIVE ones count as active', () => {
    const found = parseChannels({ sms: [market('ACTIVE'), market('PENDING'), market('active'), 'junk', null], rcs: null });
    assert.deepEqual(found.sms, { active: 2, total: 5 });
  });

  test('whatsapp status', () => {
    assert.deepEqual(parseChannels({ whatsapp: { status: 'active' } }).whatsapp, { status: 'ACTIVE' });
    assert.deepEqual(parseChannels({ whatsapp: {} }).whatsapp, { status: null });
  });

  test('garbage input never throws and reads as no channel', () => {
    for (const garbage of [null, undefined, 42, 'text', [], [1, 2], { sms: 'x', rcs: 'x', whatsapp: 'x' }, { sms: { a: 1 }, rcs: [] }]) {
      const found = parseChannels(garbage);
      assert.deepEqual(found.sms, { active: 0, total: 0 });
      assert.ok(['missing', 'unknown'].includes(found.rcs.state));
    }
    assert.equal(parseChannels(null).rcs.state, 'missing');
    assert.equal(parseChannels({ rcs: 'x' }).rcs.state, 'unknown');
  });

  test('blank strings are null', () => {
    const found = parseChannels({ rcs: { status: 'ACTIVE', reason: '  ', display_name: '', id: '' } });
    assert.equal(found.rcs.reason, null);
    assert.equal(found.rcs.displayName, null);
    assert.equal(found.rcs.agentId, null);
  });
});

describe('parseContact', () => {
  test('available_channels "sms"', () => {
    assert.deepEqual(parseContact({ available_channels: 'sms', default_channel: 'sms', opt_out: false }), { known: true, availableChannels: ['sms'], defaultChannel: 'sms', optOut: false });
  });

  test('available_channels "sms,rcs"', () => {
    assert.deepEqual(parseContact({ available_channels: 'sms,rcs', default_channel: 'rcs', opt_out: false }), { known: true, availableChannels: ['sms', 'rcs'], defaultChannel: 'rcs', optOut: false });
  });

  test('spaces and case are tolerated', () => {
    const found = parseContact({ available_channels: ' SMS , RCS ,, ', default_channel: 'RCS' });
    assert.deepEqual(found.availableChannels, ['sms', 'rcs']);
    assert.equal(found.defaultChannel, 'rcs');
  });

  test('opt_out is true only for the boolean true', () => {
    assert.equal(parseContact({ available_channels: 'sms', opt_out: true }).optOut, true);
    assert.equal(parseContact({ available_channels: 'sms', opt_out: 'true' }).optOut, false);
    assert.equal(parseContact({ available_channels: 'sms', opt_out: 1 }).optOut, false);
  });

  test('a contact without channels is known and lists none', () => {
    assert.deepEqual(parseContact({}), { known: true, availableChannels: [], defaultChannel: null, optOut: false });
    assert.deepEqual(parseContact(null), { known: true, availableChannels: [], defaultChannel: null, optOut: false });
    assert.equal(parseContact({ available_channels: ['sms'] }).availableChannels.length, 0);
  });

  test('the unknown recipient is not known', () => {
    assert.deepEqual(UNKNOWN_RECIPIENT, { known: false, availableChannels: [], defaultChannel: null, optOut: false });
  });
});

describe('expectedRoute', () => {
  const capabilityOf = (state: RcsState): Capability => ({ rcs: { state, status: null, reasonCode: null, reason: null, displayName: null, agentId: null }, sms: { active: 1, total: 1 }, whatsapp: null });
  const recipients: Record<string, Recipient> = {
    unknown: UNKNOWN_RECIPIENT,
    listed: { known: true, availableChannels: ['sms', 'rcs'], defaultChannel: 'rcs', optOut: false },
    'not listed': { known: true, availableChannels: ['sms'], defaultChannel: 'sms', optOut: false },
    'opted out': { known: true, availableChannels: ['sms', 'rcs'], defaultChannel: 'rcs', optOut: true },
  };
  const modes: ChannelMode[] = ['auto', 'rcs', 'sms'];

  // What the route is for an active agent, by recipient and mode.
  const active: Record<string, Record<ChannelMode, 'rcs' | 'sms' | 'refused'>> = {
    unknown: { auto: 'rcs', rcs: 'rcs', sms: 'sms' },
    listed: { auto: 'rcs', rcs: 'rcs', sms: 'sms' },
    'not listed': { auto: 'sms', rcs: 'refused', sms: 'sms' },
    'opted out': { auto: 'refused', rcs: 'refused', sms: 'refused' },
  };
  // Without an active agent RCS is never used.
  const without: Record<string, Record<ChannelMode, 'rcs' | 'sms' | 'refused'>> = {
    unknown: { auto: 'sms', rcs: 'refused', sms: 'sms' },
    listed: { auto: 'sms', rcs: 'refused', sms: 'sms' },
    'not listed': { auto: 'sms', rcs: 'refused', sms: 'sms' },
    'opted out': { auto: 'refused', rcs: 'refused', sms: 'refused' },
  };

  for (const state of ['active', 'pending', 'provisioning', 'action-needed', 'missing', 'unknown'] as const) {
    for (const [who, recipient] of Object.entries(recipients)) {
      for (const mode of modes) {
        const want = (state === 'active' ? active : without)[who]?.[mode];
        test(`agent ${state}, recipient ${who}, mode ${mode} is ${want}`, () => {
          const route = expectedRoute(capabilityOf(state), recipient, mode);
          assert.equal(route.expect, want);
          assert.ok(route.reason.length > 20);
        });
      }
    }
  }

  test('the reasons say why', () => {
    const agent = capabilityOf('active');
    assert.match(expectedRoute(agent, recipients['opted out'] as Recipient, 'auto').reason, /BUSINESS_004/);
    assert.match(expectedRoute(agent, recipients['not listed'] as Recipient, 'auto').reason, /does not list RCS/);
    assert.match(expectedRoute(agent, recipients['not listed'] as Recipient, 'rcs').reason, /never falls back/);
    assert.match(expectedRoute(capabilityOf('missing'), recipients.listed as Recipient, 'auto').reason, /no active RCS agent/);
    assert.match(expectedRoute(agent, recipients.listed as Recipient, 'sms').reason, /pinned to SMS/);
    assert.match(expectedRoute(agent, recipients.listed as Recipient, 'auto').reason, /falls back to SMS/);
  });
});
