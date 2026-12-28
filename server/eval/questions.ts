/**
 * Questions about Git's manual. `answer` is text that appears on the right page, so a
 * result counts only if its page contains it. Written before looking at any search results.
 *
 * "own words" avoids the manual's wording, the way you ask when you don't know the term.
 * "exact" uses a specific name or option.
 */
export interface Question {
  kind: 'own words' | 'exact';
  ask: string;
  doc: string;
  answer: string;
}

const q = (kind: Question['kind']) => (ask: string, doc: string, answer: string): Question => ({ kind, ask, doc, answer });
const own = q('own words');
const exact = q('exact');

export const questions: Question[] = [
  own('How can I find which change introduced a bug without testing every version?', 'git-bisect', 'binary search'),
  own('Can the hunt for a faulty change run a script by itself?', 'git-bisect', 'exit with code 0'),
  own('What if a version cannot be tested because it does not compile?', 'git-bisect', 'cannot be tested'),
  own('Who last touched each line of a file?', 'git-blame', 'Annotates each line'),
  own('Put my unfinished work aside so I can handle something urgent', 'git-stash', 'Interrupted workflow'),
  own('I threw away my shelved work by accident, can I get it back?', 'git-stash', 'Recovering stash entries'),
  own('Shelve files that are not being tracked yet as well', 'git-stash', 'All untracked files are also stashed'),
  own('Undo the latest snapshot but keep my edits', 'git-reset', 'Undo a commit and redo'),
  own('Throw away the last few snapshots completely', 'git-reset', 'Undo commits permanently'),
  own('Take a file back out of what is about to be saved', 'git-reset', 'Undo add'),
  own('Cancel out an old change that others already have, without rewriting the past', 'git-revert', 'record some new commits'),
  own('Copy one specific change from somewhere else onto my line of work', 'git-cherry-pick', 'apply the change each one introduces'),
  own('Work on two lines of development at the same time in different folders', 'git-worktree', 'more than one branch at a time'),
  own('I deleted an extra checkout folder by hand, how do I tidy up what is left?', 'git-worktree', 'Prune worktree information'),
  own('Delete junk files that were never added', 'git-clean', 'Cleans the working tree by recursively removing'),
  own('See what would be deleted without actually deleting', 'git-clean', "Don't actually remove anything"),
  own('Where is the history of where my branches used to point?', 'git-reflog', 'when the tips of branches'),
  own('Shrink the repository and clear out unused data', 'git-gc', 'housekeeping tasks'),
  own('Stop build output from showing up as new files', 'gitignore', 'intentionally untracked files'),
  own('Ignore everything except one folder', 'gitignore', 'exclude everything except a specific directory'),
  own('Why is a file still followed even though I listed it to be skipped?', 'gitignore', 'already tracked by Git are not affected'),
  own('Combine several small snapshots into a single one', 'git-rebase', 'fold two or more commits into one'),
  own('Why is it dangerous to rewrite history that teammates have built on?', 'git-rebase', 'RECOVERING FROM UPSTREAM REBASE'),
  own('Divide one snapshot into two', 'git-rebase', 'SPLITTING COMMITS'),
  own('Both sides edited the same line, what do the markers mean?', 'git-merge', 'HOW CONFLICTS ARE PRESENTED'),
  own('Give up joining two branches and go back to how things were', 'git-merge', 'try to reconstruct the pre-merge state'),
  own('Fix the description of the snapshot I just made', 'git-commit', 'Replace the tip of the current branch'),
  own('Record a change as written by somebody else', 'git-commit', 'Override the commit author'),
  own('Remove a branch from the server', 'git-push', 'deleted from the remote repository'),
  own('Why was my upload refused with a message about falling behind?', 'git-push', 'NOTE ABOUT FAST-FORWARDS'),
  own('Forget server branches that no longer exist there', 'git-fetch', 'PRUNING'),
  own('Mark a release with a signature', 'git-tag', 'GPG-signed tag'),
  own('I gave a release the wrong label and already shared it', 'git-tag', 'On Re-tagging'),
  own('Include another project inside mine at a fixed version', 'git-submodule', 'Inspects, updates and manages submodules'),
  own('Daily commands for someone who works alone', 'giteveryday', 'Individual Developer (Standalone)'),
  exact('--force-with-lease', 'git-push', 'without specifying the details, will protect'),
  exact('git push --follow-tags', 'git-push', '--follow-tags'),
  exact('rebase --autosquash', 'git-rebase', '--autosquash'),
  exact('git rebase --onto example', 'git-rebase', 'git rebase --onto master next topic'),
  exact('rerere-autoupdate', 'git-merge', 'rerere-autoupdate'),
  exact('merge --no-ff', 'git-merge', '--no-ff'),
  exact('git bisect skip', 'git-bisect', 'Instead of choosing a nearby commit by yourself'),
  exact('blame --ignore-revs-file', 'git-blame', '--ignore-revs-file'),
  exact('stash --keep-index', 'git-stash', '--keep-index'),
  exact('gc.auto', 'git-gc', 'gc.auto'),
  exact('GIT_DIR/info/exclude', 'gitignore', '$GIT_DIR/info/exclude'),
  exact('worktree lock --reason', 'git-worktree', 'explanation why the'),
  exact('submodule foreach', 'git-submodule', 'Evaluates an arbitrary shell command'),
  exact('commit --fixup=amend', 'git-commit', '--fixup=amend'),
  exact('tag --contains', 'git-tag', '--contains'),
];
