-- Scans can be read now, so try the ones that were turned away before.
UPDATE sources SET status = 'queued', problem = NULL, attempts = 0
WHERE status = 'failed' AND problem LIKE 'This PDF has no text to search.%';
