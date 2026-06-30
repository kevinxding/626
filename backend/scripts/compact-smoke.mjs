import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { compactThreadHistory } from '../src/services/compact/index.js';
import { buildThreadContext, SUMMARY_PREFIX } from '../src/services/contextBuilder/index.js';
import { LocalThreadStore } from '../src/services/threadStore/index.js';

const workspaceRoot = await mkdtemp(join(tmpdir(), 'pando-compact-smoke-'));

try {
  const store = new LocalThreadStore(workspaceRoot);
  const threadId = 'thread_compact_smoke';
  await store.createThread({ threadId, sessionId: 'compact-smoke', title: 'Compact smoke', cwd: workspaceRoot });

  for (let index = 1; index <= 18; index += 1) {
    await store.appendMessage(threadId, {
      id: `msg_user_${index}`,
      role: 'user',
      content: `User request ${index}: preserve task intent ${index}.`,
      createdAtMs: Date.now() + index,
    });
    await store.appendMessage(threadId, {
      id: `msg_assistant_${index}`,
      role: 'assistant',
      content: `Assistant response ${index}.`,
      createdAtMs: Date.now() + index,
    });
  }

  const compaction = await compactThreadHistory({
    store,
    threadId,
    sessionId: 'compact-smoke',
    config: compactSmokeConfig(),
    context: { maxContextChars: 1_200, minRecentMessages: 6 },
    trigger: 'manual',
    reason: 'user_requested',
    phase: 'standalone_turn',
    fetch: mockCompactionFetch,
  });

  assert.equal(compaction.status, 'completed');
  assert.equal(compaction.trigger, 'manual');
  assert.ok(compaction.coveredMessageCount > 0);
  assert.ok(compaction.replacementMessageCount >= 2);
  assert.ok(compaction.retainedUserMessageCount >= 1);
  assert.match(compaction.summary, /Current progress/);

  const context = buildThreadContext({
    messages: await store.readMessages(threadId),
    compactions: await store.readCompactions(threadId),
    checkpoints: [],
    options: { maxContextChars: 1_200, minRecentMessages: 6 },
  });

  assert.equal(context.stats.compactionSummaryIncluded, true);
  assert.equal(context.stats.replacementMessageCount, compaction.replacementMessageCount);
  assert.equal(context.initialMessages[context.stats.replacementMessageCount - 1].role, 'user');
  assert.match(context.initialMessages[context.stats.replacementMessageCount - 1].content, new RegExp(SUMMARY_PREFIX.slice(0, 32)));
  assert.ok(context.initialMessages.some((message) => message.content.includes('User request')));

  console.log('compact smoke passed');
} finally {
  await rm(workspaceRoot, { recursive: true, force: true });
}

function compactSmokeConfig() {
  return {
    model: { provider: 'compact-smoke', name: 'compact-smoke-model' },
    providers: {
      'compact-smoke': {
        name: 'Compact smoke provider',
        baseURL: 'https://compact-smoke.invalid/v1',
        model: 'compact-smoke-model',
        protocol: 'openai-chat-completions',
        auth: { type: 'none' },
      },
    },
  };
}

async function mockCompactionFetch() {
  return new Response(JSON.stringify({
    choices: [
      {
        message: {
          content: [
            '# Current progress',
            '- User requests were analyzed and previous tool output was removed from live context.',
            '# Key constraints',
            '- Preserve current task intent and clear next steps.',
            '# Next steps',
            '- Continue from the retained recent requests.',
          ].join('\n'),
        },
      },
    ],
    usage: {
      prompt_tokens: 100,
      completion_tokens: 40,
      total_tokens: 140,
    },
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
