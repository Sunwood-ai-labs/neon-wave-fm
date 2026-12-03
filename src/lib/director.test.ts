import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BROADCAST_DURATION_SEC,
  FloorStateMachine,
  buildEndingDirectorCue,
  buildHostSystemInstruction,
  buildOpeningKickoffPrompt,
  computeBroadcastPhase,
  formatTimecode,
  formatTranscriptForCopy,
  shouldTriggerEndingCue,
} from './director';
import { DEFAULT_PODCAST_CONFIG } from '../types/podcast';

test('computeBroadcastPhase transitions accurately across 60s timeline', () => {
  assert.equal(computeBroadcastPhase(0, false, false), 'OFF_AIR');
  assert.equal(computeBroadcastPhase(0, true, false), 'OPENING');
  assert.equal(computeBroadcastPhase(14.9, true, false), 'OPENING');
  assert.equal(computeBroadcastPhase(15, true, false), 'TALK');
  assert.equal(computeBroadcastPhase(44.9, true, false), 'TALK');
  assert.equal(computeBroadcastPhase(45, true, false), 'ENDING');
  assert.equal(computeBroadcastPhase(59.9, true, false), 'ENDING');
  assert.equal(computeBroadcastPhase(BROADCAST_DURATION_SEC, true, false), 'ENDED');
  assert.equal(computeBroadcastPhase(20, false, true), 'ENDED');
});

test('shouldTriggerEndingCue fires once at 45 seconds (15 seconds remaining)', () => {
  assert.equal(shouldTriggerEndingCue(44.9, false), false);
  assert.equal(shouldTriggerEndingCue(45, false), true);
  assert.equal(shouldTriggerEndingCue(45, true), false);
  assert.equal(shouldTriggerEndingCue(52, true), false);
});

test('FloorStateMachine enforces single active speaker and alternates A <-> B cleanly', () => {
  const fsm = new FloorStateMachine();
  const start = fsm.startBroadcast('A');
  assert.equal(start.speaker, 'A');
  assert.equal(start.turnId, 1);

  // Only Host A can forward audio; Host B premature audio is blocked
  assert.equal(fsm.canForwardAudioFrom('A'), true);
  assert.equal(fsm.canForwardAudioFrom('B'), false);
  assert.equal(fsm.recordAudioChunk('B', 200), false);
  assert.equal(fsm.recordAudioChunk('A', 250), true);

  // Stale playback completion from wrong host or wrong turnId is ignored
  const stale = fsm.completePlaybackAndAdvance('B', 1);
  assert.equal(stale.advanced, false);
  const wrongTurn = fsm.completePlaybackAndAdvance('A', 99);
  assert.equal(wrongTurn.advanced, false);

  // Valid completion hands floor to Host B
  assert.equal(fsm.onModelTurnComplete('A'), true);
  const handoffB = fsm.completePlaybackAndAdvance('A', 1);
  assert.equal(handoffB.advanced, true);
  assert.equal(handoffB.nextSpeaker, 'B');
  assert.equal(handoffB.turnId, 2);
  assert.equal(fsm.canForwardAudioFrom('A'), false);
  assert.equal(fsm.canForwardAudioFrom('B'), true);

  // Valid completion hands floor back to Host A
  const handoffA = fsm.completePlaybackAndAdvance('B', 2);
  assert.equal(handoffA.advanced, true);
  assert.equal(handoffA.nextSpeaker, 'A');
  assert.equal(handoffA.turnId, 3);
});

test('FloorStateMachine handles listener cut-in and ending wrap-up cleanly', () => {
  const fsm = new FloorStateMachine();
  fsm.startBroadcast('A');

  fsm.beginListenerCutIn();
  assert.equal(fsm.getActiveSpeaker(), 'listener');
  assert.equal(fsm.canForwardAudioFrom('A'), false);
  assert.equal(fsm.canForwardAudioFrom('B'), false);

  const resumed = fsm.endListenerCutIn();
  assert.equal(resumed.nextSpeaker, 'B');

  fsm.markEndingPhase();
  const wrap1 = fsm.completePlaybackAndAdvance('B', resumed.turnId);
  assert.equal(wrap1.shouldWrapBroadcast, false);
  assert.equal(wrap1.nextSpeaker, 'A');

  const wrap2 = fsm.completePlaybackAndAdvance('A', wrap1.turnId);
  assert.equal(wrap2.shouldWrapBroadcast, true);
  assert.equal(wrap2.nextSpeaker, null);
});

test('Prompt builders and transcript formatter produce clean Japanese radio output', () => {
  const sysA = buildHostSystemInstruction(
    DEFAULT_PODCAST_CONFIG.hostA,
    DEFAULT_PODCAST_CONFIG.hostB,
    DEFAULT_PODCAST_CONFIG,
  );
  assert.ok(sysA.includes('ミナ'));
  assert.ok(sysA.includes('ケンジ'));
  assert.ok(sysA.includes(DEFAULT_PODCAST_CONFIG.topic));

  const kickoff = buildOpeningKickoffPrompt(DEFAULT_PODCAST_CONFIG);
  assert.ok(kickoff.includes('残り60秒'));

  const cue = buildEndingDirectorCue(15);
  assert.ok(cue.includes('残り15秒'));

  assert.equal(formatTimecode(0), '00:00');
  assert.equal(formatTimecode(45.8), '00:45');
  assert.equal(formatTimecode(60), '01:00');

  const script = formatTranscriptForCopy(
    [
      {
        id: '1',
        speaker: 'A',
        speakerName: 'ミナ',
        text: 'こんばんは！今夜のテーマはこちら！',
        elapsedSec: 3,
        isFinal: true,
        timestamp: 1000,
      },
    ],
    DEFAULT_PODCAST_CONFIG,
  );
  assert.ok(script.includes('[00:03] ミナ: こんばんは！今夜のテーマはこちら！'));
});
