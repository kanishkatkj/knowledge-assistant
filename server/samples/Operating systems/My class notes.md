Class notes, scheduling and exam tips

The final exam counts for 50 marks, and the rest comes from the midterm and the lab.
We need 75 percent attendance to be allowed into the final exam.

A process is a program that is running, with its own memory and registers. It moves between the states new, ready, running, waiting and terminated.
A context switch saves the state of one process and loads the state of the next one. No useful work is done during the switch, so too many of them slow the system down.

CPU scheduling decides which ready process runs next.
First come first served is simple, but one long process makes every short process behind it wait. This is called the convoy effect.
Shortest job first gives the lowest average waiting time, but the system has to guess how long each job will take.
Round robin gives every process a small time slice in turn. If the slice is too long, it behaves like first come first served. If it is too short, most of the time is spent on context switches.

A system is thrashing when it spends more time moving pages in and out than running programs. Giving each process enough frames, or running fewer programs, stops it.
