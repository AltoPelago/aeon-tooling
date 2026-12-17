import { tap } from 'node:test/reporters';

export default async function* strictTap(events) {
  let summary;
  async function* recordSummary() {
    for await (const event of events) {
      if (event.type === 'test:summary' && event.data.file === undefined) {
        summary = event.data;
      }
      yield event;
    }
  }

  yield* tap(recordSummary());

  if (!summary || summary.counts.tests === 0 || summary.counts.skipped !== 0) {
    process.exitCode = 1;
    yield '# Compatibility tests must run and complete with zero skips.\n';
  }
}
