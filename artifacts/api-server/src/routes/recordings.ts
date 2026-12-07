import { Router } from 'express';
import { db, practiceSessionsTable } from '@workspace/db';
import { and, eq } from 'drizzle-orm';
import path from 'path';
import { recordingsDirectory } from '../lib/storage';

const router = Router();
router.get('/:filename', async (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  const filename = req.params.filename;
  if (!/^session-[0-9]+-[a-z0-9]+\.(webm|wav|mp4|ogg)$/.test(filename) || filename !== path.basename(filename)) {
    res.status(404).json({ error: 'Recording not found' });
    return;
  }
  const [session] = await db.select({ id: practiceSessionsTable.id })
    .from(practiceSessionsTable)
    .where(and(eq(practiceSessionsTable.userId, req.user.id), eq(practiceSessionsTable.audioUrl, `/uploads/${filename}`)))
    .limit(1);
  if (!session) {
    res.status(404).json({ error: 'Recording not found' });
    return;
  }
  res.set('X-Content-Type-Options', 'nosniff');
  res.sendFile(filename, { root: recordingsDirectory, dotfiles: 'deny', cacheControl: false, lastModified: false }, error => {
    if (!error) return;
    if (res.headersSent) { next(error); return; }
    if ('statusCode' in error && error.statusCode === 404) {
      res.status(404).json({ error: 'Recording not found' });
      return;
    }
    next(error);
  });
});
export default router;
