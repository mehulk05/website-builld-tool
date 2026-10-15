"use strict";

// Pass one value through a POSIX shell without letting its contents become syntax.
module.exports = (value) => "'" + String(value).replace(/'/g, "'\"'\"'") + "'";
