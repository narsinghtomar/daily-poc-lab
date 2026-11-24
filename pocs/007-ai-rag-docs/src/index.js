'use strict';

module.exports = {
  ...require('./config'),
  ...require('./loadDocs'),
  ...require('./chunkMarkdown'),
};
