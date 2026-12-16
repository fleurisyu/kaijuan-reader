@echo off
cd /d "%~dp0"
where node >nul 2>&1 || (echo Please install Node.js 22+ from nodejs.org && pause && exit /b 1)
if not exist "node_modules\@huggingface\transformers\package.json" (
  echo Installing the local translation engine...
  call npm ci --ignore-scripts --no-audit --no-fund
  if errorlevel 1 echo Translation unavailable. Starting the reader without it.
)
node server.js --open
pause
