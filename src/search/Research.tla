---- MODULE Research ----
EXTENDS Naturals
CONSTANT Fault
VARIABLES phase, valid, fits, returned, cited
vars == <<phase, valid, fits, returned, cited>>
Init == /\ phase = "start"
        /\ valid \in BOOLEAN /\ fits \in BOOLEAN
        /\ returned = FALSE /\ cited = FALSE
Retrieve == /\ phase = "start" /\ phase' = "read"
            /\ returned' = (fits \/ Fault = "budget")
            /\ UNCHANGED <<valid, fits, cited>>
Publish == /\ phase = "read" /\ phase' = "done"
           /\ cited' = ((valid \/ Fault = "source") /\ (returned \/ Fault = "missing"))
           /\ UNCHANGED <<valid, fits, returned>>
Advance == Retrieve \/ Publish
Next == Advance \/ (phase = "done" /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars /\ WF_vars(Advance)
Safe == /\ (returned => fits)
        /\ (cited => (valid /\ returned))
Progress == <>(phase = "done")
====
