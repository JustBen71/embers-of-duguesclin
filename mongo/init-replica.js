// Exécuté une fois par le service mongo-init : idempotent.
try {
  rs.status();
  print('replica set déjà initialisé');
} catch (e) {
  rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: 'mongo:27017' }] });
  print('replica set rs0 initialisé');
}
