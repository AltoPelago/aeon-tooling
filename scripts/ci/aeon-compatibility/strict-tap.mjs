import { tap } from 'node:test/reporters';

export default async function* strictTap(events) {
  let summary;
  let skipped = false;
  async function* recordSummary() {
    for await (const event of events) {
      if (event.type === 'test:summary' && event.data.file === undefined) {
        summary = event.data;
      }
      // Node's summary counts skipped tests but can omit a skipped suite.
      if (event.type === 'test:pass' && event.data.skip !== undefined) {
        skipped = true;
      }
      yield event;
    }
  }

  yield* tap(recordSummary());

  if (!summary || summary.counts.tests === 0 || summary.counts.skipped !== 0 || skipped) {
    process.exitCode = 1;
    yield '# Compatibility tests must run and complete with zero skips.\n';
  }
}
