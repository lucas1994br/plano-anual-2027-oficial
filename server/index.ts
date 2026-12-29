import { config } from "./config.js";
import { app } from "./app.js";
import { sheetsRepository } from "./repositories/sheetsRepository.js";

app.listen(config.port, () => {
  console.log(
    `[API Node.js] Rodando em http://localhost:${config.port} (driver: ${sheetsRepository.getActiveDriver()})`
  );
});

