import { startOffice } from './office.ts';

/** One office for all desktop tests; its address goes to the tests in HALLWAY_TEST_OFFICE. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const office = await startOffice();
  process.env.HALLWAY_TEST_OFFICE = office.base;
  return () => office.stop();
}
