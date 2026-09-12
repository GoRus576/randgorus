module.exports = {
  apps: [
    {
      name: 'randgorus',
      script: './index.js',
      cwd: '/opt/randgorus',
      uid: 'randgorus',
      gid: 'randgorus',
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      restart_delay: 3000,
      max_memory_restart: '300M',
      kill_timeout: 10000,
      env: {
        NODE_ENV: 'production',
        NODE_OPTIONS: '--use-system-ca'
      }
    },
    {
      name: 'randgorus-web',
      script: './web/server.js',
      cwd: '/opt/randgorus',
      uid: 'randgorus',
      gid: 'randgorus',
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      restart_delay: 3000,
      max_memory_restart: '300M',
      kill_timeout: 10000,
      env: {
        NODE_ENV: 'production',
        NODE_OPTIONS: '--use-system-ca'
      }
    }
  ]
};
