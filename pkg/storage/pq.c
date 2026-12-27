// Only the synchronous text subset of the libpq ABI. Resolve once so a build
// needs no PostgreSQL headers and local commands can run without libpq.
#include <dlfcn.h>
#include <pthread.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

typedef struct pg_conn PGconn;
typedef struct pg_result PGresult;
typedef void (*Notice)(void *, const char *);
enum { CONNECTION_OK = 0, PGRES_COMMAND_OK = 1, PGRES_TUPLES_OK = 2 };

static PGconn *(*PQconnectdbParams)(const char *const *, const char *const *, int);
static int (*PQstatus)(const PGconn *);
static int (*PQsslInUse)(PGconn *);
static Notice (*PQsetNoticeProcessor)(PGconn *, Notice, void *);
static void (*PQfinish)(PGconn *);
static PGresult *(*PQexecParams)(PGconn *, const char *, int, const unsigned int *,
                                const char *const *, const int *, const int *, int);
static int (*PQresultStatus)(const PGresult *);
static char *(*PQresultErrorField)(const PGresult *, int);
static int (*PQntuples)(const PGresult *);
static int (*PQnfields)(const PGresult *);
static int (*PQgetlength)(const PGresult *, int, int);
static char *(*PQgetvalue)(const PGresult *, int, int);
static void (*PQclear)(PGresult *);

static int loaded;
static void load_libpq(void) {
#ifdef __APPLE__
    void *lib = dlopen("/opt/homebrew/opt/libpq/lib/libpq.dylib", RTLD_NOW | RTLD_LOCAL);
    if (!lib) lib = dlopen("/usr/local/opt/libpq/lib/libpq.dylib", RTLD_NOW | RTLD_LOCAL);
#else
    void *lib = dlopen("libpq.so.5", RTLD_NOW | RTLD_LOCAL);
#endif
    if (!lib) return;
#define LOAD(name) if (!(name = dlsym(lib, #name))) { dlclose(lib); return; }
    LOAD(PQconnectdbParams)
    LOAD(PQstatus)
    LOAD(PQsslInUse)
    LOAD(PQsetNoticeProcessor)
    LOAD(PQfinish)
    LOAD(PQexecParams)
    LOAD(PQresultStatus)
    LOAD(PQresultErrorField)
    LOAD(PQntuples)
    LOAD(PQnfields)
    LOAD(PQgetlength)
    LOAD(PQgetvalue)
    LOAD(PQclear)
#undef LOAD
    loaded = 1;
}

int32_t alex_pg_load(void) {
    static pthread_once_t once = PTHREAD_ONCE_INIT;
    return pthread_once(&once, load_libpq) == 0 && loaded;
}

// Never forward server notices, SQL or libpq diagnostics containing user data.
static void quiet(void *arg, const char *message) { (void)arg; (void)message; }

uint64_t alex_pg_connect(const char *url, size_t size) {
    if (!size || url[size - 1]) return 0;
    const char *roots = getenv("PGSSLROOTCERT");
#ifdef __APPLE__
    if (!roots || !*roots) roots = "/etc/ssl/cert.pem";
#else
    if (!roots || !*roots) roots = "system";
#endif
    // Expand dbname first. Subsequent parameters override URL and env defaults.
    const char *keys[] = {"dbname", "sslmode", "sslrootcert", "gssencmode",
                          "connect_timeout", "client_encoding", "application_name", "options", NULL};
    const char *values[] = {url, "verify-full", roots, "disable", "12", "UTF8", "alexandria",
                            "-c statement_timeout=60000 -c timezone=America/Indiana/Indianapolis", NULL};
    PGconn *conn = PQconnectdbParams(keys, values, 1);
    if (!conn) return 0;
    if (PQstatus(conn) != CONNECTION_OK || !PQsslInUse(conn)) {
        PQfinish(conn);
        return 0;
    }
    PQsetNoticeProcessor(conn, quiet, NULL);
    return (uintptr_t)conn;
}

void alex_pg_finish(uint64_t db) { PQfinish((PGconn *)(uintptr_t)db); }

uint64_t alex_pg_exec(uint64_t db, const char *input, size_t size, uint64_t count,
                      char *state, size_t capacity) {
    if (!size || input[size - 1] || count > 65535) return 0;
    const char **args = count ? malloc(count * sizeof(*args)) : NULL;
    if (count && !args) return 0;
    // The last byte is NUL, so each string is bounded by this call's input.
    const char *p = input;
    for (size_t i = 0; i < count; i++) {
        p += strlen(p) + 1;
        if (p == input + size) { free(args); return 0; }
        args[i] = p;
    }
    PGresult *r = PQexecParams((PGconn *)(uintptr_t)db, input, (int)count, NULL, args, NULL, NULL, 0);
    free(args);
    if (!r) return 0;
    int status = PQresultStatus(r);
    if (status == PGRES_COMMAND_OK || status == PGRES_TUPLES_OK) return (uintptr_t)r;
    const char *code = PQresultErrorField(r, 'C');
    if (capacity == 5 && code && strlen(code) == 5 &&
        strspn(code, "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ") == 5) memcpy(state, code, 5);
    PQclear(r);
    return 0;
}

uint64_t alex_pg_rows(uint64_t r) { return PQntuples((PGresult *)(uintptr_t)r); }
uint64_t alex_pg_cols(uint64_t r) { return PQnfields((PGresult *)(uintptr_t)r); }
void alex_pg_clear(uint64_t r) { PQclear((PGresult *)(uintptr_t)r); }

// A short buffer only reports the size. The caller retains the immutable PGresult.
uint64_t alex_pg_field(uint64_t result, uint64_t row, uint64_t col, char *dest, size_t capacity) {
    PGresult *r = (PGresult *)(uintptr_t)result;
    size_t n = PQgetlength(r, (int)row, (int)col);
    if (n && n <= capacity) memcpy(dest, PQgetvalue(r, (int)row, (int)col), n);
    return n;
}
