#!/bin/bash
# relink.sh <tree>: links of the copy that name the shared checkout name the copy
T=$(cd $1 && pwd); S=/Users/thomas/dev/reactivescript
find $T/{ports,examples,bench,tooling,compiler,ref,runtime} -type l -not -path '*/target/*' -lname "$S/*" 2>/dev/null | while read l; do t=$(readlink "$l"); ln -sfn "$T${t#$S}" "$l"; echo "${l#$T/}"; done
