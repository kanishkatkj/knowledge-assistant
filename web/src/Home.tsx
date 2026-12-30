import { Link } from 'react-router-dom';
import type { User } from './api.ts';
import { DemoButton } from './DemoButton.tsx';
import { Desk } from './Desk.tsx';
import { Lamp } from './Lamp.tsx';

/** The first page. `user` is undefined while the app is still finding out who is there. */
export function Home({ user, onDemo }: { user: User | null | undefined; onDemo: (user: User) => void }) {
  return (
    <div className="home">
      <section className="hero">
        <div className="scene"><Desk /><Lamp big /></div>
        <div className="pitch">
          <h1>Ask your own notes</h1>
          <p>Keep your PDFs, Word files, photos and notes in one library. Ask a question, and get an answer with the page it came from.</p>
          <div className="actions">
            {user && <Link className="button primary" to="/library">Open my library</Link>}
            {user === null && <Link className="button primary" to="/signup">Create account</Link>}
            {user === null && <Link className="button" to="/login">Log in</Link>}
            {user === null && <DemoButton onDone={onDemo} />}
          </div>
          {user && <small>{user.demo ? "You're trying the demo" : `You're logged in as ${user.email}`}</small>}
        </div>
      </section>

      <div className="features">
        <section className="feature wide">
          <div>
            <h2>Answers you can check</h2>
            <p>Every answer links to the page it used. If your files don't cover the question, it tells you so.</p>
          </div>
          <div className="demo chat" aria-hidden="true">
            <p className="q">Why does a hash table get slow?</p>
            <p className="a">When many keys land in the same bucket, a lookup has to check them one by one <span className="cite">1</span></p>
            <p className="from"><span className="cite">1</span> Data structures, page 12</p>
          </div>
        </section>

        <section className="feature">
          <h2>See where sources disagree</h2>
          <p>It compares your files and puts the exact sentences side by side.</p>
          <div className="demo versus" aria-hidden="true">
            <blockquote>Attendance counts for 10 marks.</blockquote>
            <blockquote>Attendance counts for 5 marks.</blockquote>
          </div>
        </section>

        <section className="feature">
          <h2>Sorted in one click</h2>
          <p>By subject or by type. Don't like it? Go back to your old arrangement.</p>
          <div className="demo sort" aria-hidden="true">
            <div><i /><i /><i /><b>Question banks</b></div>
            <div><i /><i /><b>Short notes</b></div>
            <div><i /><i /><i /><i /><b>Study material</b></div>
          </div>
        </section>

        <section className="feature wide flip">
          <div>
            <h2>Scanned pages work too</h2>
            <p>Printed pages that are only pictures get read and become searchable, even the ones that were scanned upside down.</p>
          </div>
          <div className="demo scan" aria-hidden="true"><div className="sheet"><i /><i /><i /><i /><i /><i /></div></div>
        </section>
      </div>
    </div>
  );
}
