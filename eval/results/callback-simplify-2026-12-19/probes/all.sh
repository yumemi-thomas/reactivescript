#!/bin/sh
# every set of the review and of this round (w1–w8) through h.mjs (its paths are this machine's); every set in parallel, env passed on
for w in ${SETS:-w1 w1b w2 w2b w3 w4 w4b w5 w6 w7}; do node h.mjs $w.mjs > out-$w.txt 2>&1 & done; wait
for w in ${SETS:-w1 w1b w2 w2b w3 w4 w4b w5 w6 w7}; do grep -h BAD out-$w.txt; done | cut -c1-${W:-170}
