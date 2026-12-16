#!/bin/sh
set -eu
cd "$(dirname "$0")"
out=${ACP_JAVA_BUILD:-build}
mkdir -p "$out/classes" "$out/tests"
javac --release 17 -encoding UTF-8 -Xlint:all -d "$out/classes" src/main/java/dev/acpcontinuity/*.java
jar --create --file "$out/acp-continuity.jar" -C "$out/classes" dev/acpcontinuity -C ../.. LICENSE
javac --release 17 -encoding UTF-8 -Xlint:all -cp "$out/acp-continuity.jar" -d "$out/tests" src/test/java/dev/acpcontinuity/*.java
java -ea -cp "$out/acp-continuity.jar:$out/tests" dev.acpcontinuity.Unit
