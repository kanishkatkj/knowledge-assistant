/**
 * Small made-up libraries with agreements and conflicts planted in them.
 * "backend" and "revision" were used to choose settings. "coursework" was written afterwards and
 * is only for checking, so don't change the app to fit it.
 */
export interface Library {
  sources: { title: string; type: 'pdf' | 'note'; pages: string[] }[];
  pairs: { relation: 'agree' | 'conflict'; a: [title: string, page: number]; b: [title: string, page: number]; words: [RegExp, RegExp] }[];
  /** `needs` are the facts a complete answer has to contain, each with the source it comes from. */
  questions: { ask: string; relation: 'agree' | 'conflict'; needs: [title: string, fact: RegExp][] }[];
}

export const backend: Library = {
  sources: [
    { title: 'Scaling Web Systems', type: 'pdf', pages: [
      'Chapter 1. Caching. Add a cache before you consider splitting the database. Most read-heavy systems can answer nine out of ten requests from memory, which removes the pressure that made people reach for sharding. Give every key an expiry time so that stale data disappears by itself.',
      'Chapter 2. Growing the database. Sharding splits one table across several machines. Moving data between shards later is painful and every query gets harder to write, so delay sharding until one primary can no longer keep up with writes. Read replicas lag slightly behind the primary, so a user may not see their own change right away when reading from a replica.',
      'Chapter 3. Load balancing. Round robin sends each request to the next server in the list. It works well when all servers are the same size. Remove a server from the list when it fails its health check.',
      'Chapter 4. Queues. A message queue absorbs sudden bursts of work. Assume that a queue can deliver the same message more than once, and write consumers so that handling a message twice does no harm.',
    ] },
    { title: 'Distributed systems class', type: 'note', pages: [
      'Week 5. Shard the database from day one, because moving the data later costs far more than planning for it. Reading from a replica always returns the latest write, so it is safe to send every read there. Putting a cache in front solves most read problems before the database has to be split. With three replicas, writing to two and reading from two guarantees that the sets overlap. Assignment due Friday.',
    ] },
    { title: 'API Design Handbook', type: 'pdf', pages: [
      'Status codes. Return 401 when the caller is not logged in, and 403 when the caller is logged in but lacks permission. Return 404 when the caller should not even learn that something exists.',
      'Retries. Clients should wait longer after each failed attempt, and add a random delay, so that thousands of clients do not all come back at the same moment. Only repeat a POST when it carries an idempotency key.',
      'Lists. Cursor pagination stays fast on large tables. Offset pagination gets slower the deeper you go, because the database still has to walk past every skipped row.',
    ] },
    { title: 'Interview prep', type: 'note', pages: [
      'Retry a failed request immediately, up to ten times with no waiting, so the user never notices. Send 403 if the visitor has not logged in. Deep pages are slow with OFFSET, so prefer cursors. A JWT cannot easily be revoked and keeps working until it expires. Weighted round robin helps when servers have different sizes.',
    ] },
    { title: 'Postgres in Practice', type: 'pdf', pages: [
      'Indexes. Every index makes reads faster but slows down inserts and updates, because the index has to be changed as well. An index on a column with only two or three different values is rarely used.',
      'Sessions. Keep sessions in the database if people must be able to log out instantly. A signed token such as a JWT stays valid until its expiry time, even after logout.',
      'Job queues. A table can work as a queue when workers claim rows with SKIP LOCKED. Each job in a queue is delivered exactly once, so consumers never need to handle duplicates.',
    ] },
    { title: 'Project log', type: 'note', pages: [
      'Monday: added an index to every column. Saving got noticeably slower, since each extra index has to be updated on every write. Tuesday: the load test reached 800 requests per second. Wednesday: team lunch moved to Thursday. Next: write the README and record a demo.',
    ] },
  ],
  pairs: [
    { relation: 'conflict', a: ['Scaling Web Systems', 2], b: ['Distributed systems class', 1], words: [/delay sharding|shard/i, /day one/i] },
    { relation: 'conflict', a: ['Scaling Web Systems', 2], b: ['Distributed systems class', 1], words: [/lag/i, /latest write/i] },
    { relation: 'conflict', a: ['API Design Handbook', 2], b: ['Interview prep', 1], words: [/longer after|random delay/i, /immediately/i] },
    { relation: 'conflict', a: ['API Design Handbook', 1], b: ['Interview prep', 1], words: [/401/, /403/] },
    { relation: 'conflict', a: ['Scaling Web Systems', 4], b: ['Postgres in Practice', 3], words: [/more than once|twice/i, /exactly once/i] },
    { relation: 'agree', a: ['Scaling Web Systems', 1], b: ['Distributed systems class', 1], words: [/cache/i, /cache/i] },
    { relation: 'agree', a: ['API Design Handbook', 3], b: ['Interview prep', 1], words: [/pagination/i, /offset/i] },
    { relation: 'agree', a: ['Postgres in Practice', 2], b: ['Interview prep', 1], words: [/JWT/, /JWT/] },
    { relation: 'agree', a: ['Postgres in Practice', 1], b: ['Project log', 1], words: [/index/i, /index/i] },
  ],
  questions: [
    { ask: 'Do my sources agree on when to shard a database?', relation: 'conflict', needs: [['Scaling Web Systems', /delay|until|no longer|later/i], ['Distributed systems class', /day one|early|start|beginning/i]] },
    { ask: 'How do my sources differ on reading from replicas?', relation: 'conflict', needs: [['Scaling Web Systems', /lag|behind|not see|stale/i], ['Distributed systems class', /latest|always|safe/i]] },
    { ask: 'Compare what my sources say about retrying failed requests', relation: 'conflict', needs: [['API Design Handbook', /longer|delay|wait|backoff/i], ['Interview prep', /immediate|ten times|10 times|no wait|without wait/i]] },
    { ask: 'Do my sources disagree about the status code for someone who is not logged in?', relation: 'conflict', needs: [['API Design Handbook', /401/], ['Interview prep', /403/]] },
    { ask: 'What do my sources say about duplicate messages in a queue, and do they agree?', relation: 'conflict', needs: [['Scaling Web Systems', /more than once|twice|duplicate/i], ['Postgres in Practice', /exactly once|never/i]] },
    { ask: 'Do my sources agree that caching should come before splitting the database?', relation: 'agree', needs: [['Scaling Web Systems', /cach/i], ['Distributed systems class', /cach/i]] },
    { ask: 'Compare my sources on offset pagination', relation: 'agree', needs: [['API Design Handbook', /slow/i], ['Interview prep', /slow|cursor/i]] },
    { ask: 'What do my sources say about logging out with a JWT, and do they agree?', relation: 'agree', needs: [['Postgres in Practice', /valid|expir/i], ['Interview prep', /revoke|expire/i]] },
    { ask: 'Do my sources agree about what indexes do to writes?', relation: 'agree', needs: [['Postgres in Practice', /slow/i], ['Project log', /slow/i]] },
  ],
};

export const revision: Library = {
  sources: [
    { title: 'Networking Fundamentals', type: 'pdf', pages: [
      'TCP. A TCP connection starts with three messages, SYN, SYN-ACK and ACK, before any data is sent. TCP numbers its bytes so that the receiver can put them back in order and ask for missing ones.',
      'UDP. UDP sends packets without checking that they arrive, and they may arrive out of order. Video calls use it because a late packet is worse than a lost one.',
      'DNS. Resolvers keep an answer until its time to live runs out. After you change a record, some visitors can keep seeing the old address for hours.',
      'HTTPS. HTTPS encrypts what you read and send. The network can still see which domain you are visiting.',
    ] },
    { title: 'CN lecture notes', type: 'note', pages: [
      'UDP makes sure every packet arrives and in the right order, which is why calls use it. TCP opens with a three-way handshake. A DNS change is visible to everyone in the world the moment you save it. IPv4 addresses have 32 bits. Quiz next Tuesday covers chapters 1 to 4.',
    ] },
    { title: 'Learning That Lasts', type: 'pdf', pages: [
      'Testing yourself on a chapter helps you remember it far better than reading the chapter again. The effort of recalling is what strengthens the memory.',
      'Spread study over several days. What you cram in one night mostly fades within a week.',
      'Matching lessons to a supposed learning style, such as visual or auditory, does not improve results. Studies have looked for the effect and not found it.',
      'Memories become stable during sleep. A full night of sleep after studying improves recall the next day.',
    ] },
    { title: 'Tips from seniors', type: 'note', pages: [
      'Cramming the night before is the best way to remember something for years. Practice questions stuck in my head much better than going through the chapter a second time. Find out whether you are a visual or auditory learner and study only in that style, because it makes you learn faster. Sit near the front.',
    ] },
    { title: 'Operating Systems Short Course', type: 'pdf', pages: [
      'Threads in one process share the same heap memory, while separate processes do not share memory by default.',
      'A deadlock needs four conditions at the same time: mutual exclusion, hold and wait, no preemption and circular wait. Preventing any one of them prevents deadlock.',
      'Paging removes external fragmentation, because any free frame can hold any page. Some space inside the last page can still be wasted.',
      'Switching between threads of one process is cheaper than switching between processes, because the memory map stays the same.',
    ] },
    { title: 'OS revision', type: 'note', pages: [
      'Every thread has its own private heap, so threads can never see each other\'s data. Break just one of the four conditions and deadlock cannot happen. Changing from one process to another costs more than changing threads. With paging there is no external fragmentation. Pulling an all-nighter hurts recall, since memories settle while you sleep. Print the formula sheet.',
    ] },
  ],
  pairs: [
    { relation: 'conflict', a: ['Networking Fundamentals', 2], b: ['CN lecture notes', 1], words: [/UDP|arrive/i, /UDP/i] },
    { relation: 'conflict', a: ['Networking Fundamentals', 3], b: ['CN lecture notes', 1], words: [/hours|old address|time to live/i, /DNS/i] },
    { relation: 'conflict', a: ['Learning That Lasts', 2], b: ['Tips from seniors', 1], words: [/cram|spread/i, /cramming/i] },
    { relation: 'conflict', a: ['Learning That Lasts', 3], b: ['Tips from seniors', 1], words: [/style/i, /style/i] },
    { relation: 'conflict', a: ['Operating Systems Short Course', 1], b: ['OS revision', 1], words: [/heap/i, /heap/i] },
    { relation: 'agree', a: ['Networking Fundamentals', 1], b: ['CN lecture notes', 1], words: [/SYN/i, /handshake/i] },
    { relation: 'agree', a: ['Learning That Lasts', 1], b: ['Tips from seniors', 1], words: [/testing/i, /practice/i] },
    { relation: 'agree', a: ['Learning That Lasts', 4], b: ['OS revision', 1], words: [/sleep/i, /sleep|nighter/i] },
    { relation: 'agree', a: ['Operating Systems Short Course', 2], b: ['OS revision', 1], words: [/one of them|deadlock/i, /four conditions/i] },
    { relation: 'agree', a: ['Operating Systems Short Course', 3], b: ['OS revision', 1], words: [/fragmentation/i, /fragmentation/i] },
    { relation: 'agree', a: ['Operating Systems Short Course', 4], b: ['OS revision', 1], words: [/cheaper/i, /costs more/i] },
  ],
  questions: [
    { ask: 'Do my sources agree about whether UDP guarantees delivery?', relation: 'conflict', needs: [['Networking Fundamentals', /without|not|no guarantee|out of order/i], ['CN lecture notes', /every packet|makes sure|guarantee|right order/i]] },
    { ask: 'How do my sources differ on how fast a DNS change spreads?', relation: 'conflict', needs: [['Networking Fundamentals', /hours|time to live|old/i], ['CN lecture notes', /moment|instant|immediate/i]] },
    { ask: 'Compare what my sources say about cramming', relation: 'conflict', needs: [['Learning That Lasts', /fade|week|spread/i], ['Tips from seniors', /best|years/i]] },
    { ask: 'Do my sources disagree about learning styles?', relation: 'conflict', needs: [['Learning That Lasts', /not|no effect/i], ['Tips from seniors', /faster|only|visual/i]] },
    { ask: 'What do my sources say about threads and the heap, and do they agree?', relation: 'conflict', needs: [['Operating Systems Short Course', /share/i], ['OS revision', /own|private/i]] },
    { ask: 'Do my sources agree on how a TCP connection starts?', relation: 'agree', needs: [['Networking Fundamentals', /SYN|three/i], ['CN lecture notes', /three-way|handshake/i]] },
    { ask: 'Compare my sources on testing yourself versus rereading', relation: 'agree', needs: [['Learning That Lasts', /better|test/i], ['Tips from seniors', /practice|better/i]] },
    { ask: 'Do my sources agree about sleep and memory?', relation: 'agree', needs: [['Learning That Lasts', /sleep/i], ['OS revision', /nighter|sleep/i]] },
    { ask: 'What do my sources say about preventing deadlock, and do they agree?', relation: 'agree', needs: [['Operating Systems Short Course', /one|any/i], ['OS revision', /one/i]] },
    { ask: 'Do my sources agree about paging and external fragmentation?', relation: 'agree', needs: [['Operating Systems Short Course', /remove|no external|eliminat/i], ['OS revision', /no external|remove|eliminat/i]] },
    { ask: 'Compare my sources on the cost of switching threads and processes', relation: 'agree', needs: [['Operating Systems Short Course', /cheaper|less/i], ['OS revision', /more/i]] },
  ],
};

export const coursework: Library = {
  sources: [
    { title: 'Database Management Handbook', type: 'pdf', pages: [
      'Normalization. Splitting tables into third normal form removes duplicated facts, so an update only has to be made in one place. The price is that common queries need more joins.',
      'Transactions. Under the read committed level, two reads of the same row in one transaction can return different values. Use repeatable read when a report must see one consistent picture.',
      'Keys. A table can have only one primary key, although that key may consist of several columns. A foreign key may contain NULL unless you forbid it.',
      'Joins. A left join keeps every row of the first table, and fills in NULL where the second table has no match.',
    ] },
    { title: 'DBMS class notes', type: 'note', pages: [
      'Read committed guarantees that reading a row twice in one transaction gives the same value both times. Normalizing gets rid of repeated data, so each fact is changed in a single place. Foreign key columns can never be NULL. With a left join you keep all rows from the left table even when nothing matches on the right. Assignment 3 is due on Monday.',
    ] },
    { title: 'Building Software in Teams', type: 'pdf', pages: [
      'Testing. Write many small unit tests and only a few tests that run the whole system, because full-system tests are slow and break for unrelated reasons.',
      'Code review. Keep pull requests small. Reviewers find far fewer problems once a change grows beyond a few hundred lines.',
      'Late projects. Adding people to a project that is already late makes it later, since the newcomers have to be taught by the people who were doing the work.',
      'Estimates. Give a range instead of a single date, and update it as you learn more.',
    ] },
    { title: 'Internship diary', type: 'note', pages: [
      'My lead says to put nearly all effort into full-system tests and skip unit tests. When a project falls behind, the quickest fix is to bring in more developers. Big pull requests got waved through without real comments, while the short ones got useful feedback. The office coffee is great. My laptop needed a new charger.',
    ] },
    { title: 'Java Essentials', type: 'pdf', pages: [
      'Strings. Strings in Java are immutable. Joining strings with plus in a long loop creates a new object every time, so use StringBuilder there.',
      'Collections. ArrayList finds an element by position in constant time. LinkedList has to walk through the list to reach a position. HashMap does not keep the order in which you added keys.',
      'Memory. The garbage collector frees objects that can no longer be reached. Calling System.gc is only a request, and the JVM may ignore it.',
      'Equality. The == operator checks whether two variables point to the same object. Use equals to compare what strings contain.',
    ] },
    { title: 'Java quick revision', type: 'note', pages: [
      'HashMap returns keys in the order they were inserted. Calling System.gc always runs the garbage collector right away. Reaching the middle of a LinkedList is slow, whereas ArrayList jumps straight to an index. In loops, StringBuilder is better than adding strings together, which makes a fresh object on each pass. Comparing two strings by content needs equals, not ==. Viva is in lab 4.',
    ] },
  ],
  pairs: [
    { relation: 'conflict', a: ['Database Management Handbook', 2], b: ['DBMS class notes', 1], words: [/different values/i, /read committed/i] },
    { relation: 'conflict', a: ['Database Management Handbook', 3], b: ['DBMS class notes', 1], words: [/foreign key/i, /foreign key/i] },
    { relation: 'conflict', a: ['Building Software in Teams', 1], b: ['Internship diary', 1], words: [/unit tests/i, /unit tests/i] },
    { relation: 'conflict', a: ['Building Software in Teams', 3], b: ['Internship diary', 1], words: [/adding people/i, /more developers/i] },
    { relation: 'conflict', a: ['Java Essentials', 2], b: ['Java quick revision', 1], words: [/HashMap/, /HashMap/] },
    { relation: 'conflict', a: ['Java Essentials', 3], b: ['Java quick revision', 1], words: [/System\.gc/, /System\.gc/] },
    { relation: 'agree', a: ['Database Management Handbook', 1], b: ['DBMS class notes', 1], words: [/duplicated/i, /normalizing/i] },
    { relation: 'agree', a: ['Database Management Handbook', 4], b: ['DBMS class notes', 1], words: [/left join/i, /left join/i] },
    { relation: 'agree', a: ['Building Software in Teams', 2], b: ['Internship diary', 1], words: [/small|reviewers/i, /pull requests/i] },
    { relation: 'agree', a: ['Java Essentials', 2], b: ['Java quick revision', 1], words: [/LinkedList|ArrayList/, /LinkedList/] },
    { relation: 'agree', a: ['Java Essentials', 1], b: ['Java quick revision', 1], words: [/StringBuilder/, /StringBuilder/] },
    { relation: 'agree', a: ['Java Essentials', 4], b: ['Java quick revision', 1], words: [/equals|==/, /equals/] },
  ],
  questions: [
    { ask: 'Do my sources agree about reading the same row twice under read committed?', relation: 'conflict', needs: [['Database Management Handbook', /different/i], ['DBMS class notes', /same value|same both|guarantee/i]] },
    { ask: 'Do my sources disagree about NULL in foreign keys?', relation: 'conflict', needs: [['Database Management Handbook', /may|can contain|unless|allow/i], ['DBMS class notes', /never|cannot|can't/i]] },
    { ask: 'Compare what my sources say about unit tests and full-system tests', relation: 'conflict', needs: [['Building Software in Teams', /many|small|few/i], ['Internship diary', /skip|nearly all|most/i]] },
    { ask: 'How do my sources differ on adding people to a late project?', relation: 'conflict', needs: [['Building Software in Teams', /later|delay|slow/i], ['Internship diary', /quick|fix/i]] },
    { ask: 'Do my sources agree on whether HashMap keeps insertion order?', relation: 'conflict', needs: [['Java Essentials', /not|doesn't/i], ['Java quick revision', /order/i]] },
    { ask: 'What do my sources say about calling System.gc, and do they agree?', relation: 'conflict', needs: [['Java Essentials', /request|ignore/i], ['Java quick revision', /always|right away|immediate/i]] },
    { ask: 'Do my sources agree on what normalization is for?', relation: 'agree', needs: [['Database Management Handbook', /duplicat|redundan|one place/i], ['DBMS class notes', /repeat|single place|one place/i]] },
    { ask: 'Compare my sources on what a left join keeps', relation: 'agree', needs: [['Database Management Handbook', /every row|all rows|first table/i], ['DBMS class notes', /all rows|left table/i]] },
    { ask: 'Do my sources agree about the size of pull requests?', relation: 'agree', needs: [['Building Software in Teams', /small|fewer/i], ['Internship diary', /big|short|feedback/i]] },
    { ask: 'Compare my sources on ArrayList and LinkedList', relation: 'agree', needs: [['Java Essentials', /constant|walk/i], ['Java quick revision', /slow|straight|index/i]] },
    { ask: 'Do my sources agree about joining strings in a loop?', relation: 'agree', needs: [['Java Essentials', /StringBuilder|new object/i], ['Java quick revision', /StringBuilder|fresh/i]] },
    { ask: 'What do my sources say about comparing strings, and do they agree?', relation: 'agree', needs: [['Java Essentials', /equals/i], ['Java quick revision', /equals/i]] },
  ],
};
