import { Worker } from 'bullmq';

export const worker = new Worker('emails', async (job) => {
  return job.data;
});
