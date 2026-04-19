// vue.config.cjs

module.exports = {
  outputDir: "dist",
  assetsDir: "static",
  publicPath: "/",

  devServer: {
    host: '0.0.0.0',
    allowedHosts: 'all'
  }
};
