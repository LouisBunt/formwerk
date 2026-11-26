#include "fwkern/kernel.hpp"
#include <cmath>
#include <cstring>
#include <napi.h>
#include <Message.hxx>
#include <Message_Messenger.hxx>
#include <mutex>
#include <string>
#include <vector>
#ifdef __linux__
#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <fcntl.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <sched.h>
#include <signal.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/ioctl.h>
#include <sys/un.h>
#include <unistd.h>
#endif
namespace {

// ── Abschottung des Kern-Hosts ───────────────────────────────────────────────────────────────────────────────────
// Der Host liest fremde Dateien (Projekte, STEP, BREP) mit OpenCascade. Ein Fehler darin soll höchstens den Host
// abstürzen lassen, nie dem Nutzer schaden. Deshalb nach dem Start, vor der ersten Anfrage:
//   no_new_privs  keine neuen Rechte (auch Voraussetzung für die beiden folgenden)
//   seccomp       für alle Threads (x86_64): kein neuer Prozess (execve, fork), kein Netz (Sockets und Paare nur AF_UNIX
//                 als Strom, kein connect, kein adressiertes sendto), keine Signale an fremde Prozesse (auch nicht
//                 über F_SETOWN/SIGIO), keine Rechte,
//                 Besitzer, Zeitstempel oder erweiterten Attribute an Dateien, kein Debuggen fremder Prozesse, keine
//                 Namensräume, Mounts, Module, BPF, keine neuen io_uring-Ringe; verboten heißt EPERM
//   Landlock      für alle Threads: Schreiben nur unter den Schreib-Ordnern, Lesen nur dort und unter den
//                 Lese-Ordnern (System, Programm); kein TCP, keine Signale nach außen, kein Verbinden mit fremden
//                 Unix-Sockets
// Landlock gilt auch für Aufträge über die io_uring-Ringe, die libuv vor dem Abschotten schon offen hat; der
// Systemaufruf-Filter sieht sie nicht. Über sie bliebe UDP möglich – zu lesen gibt es dann aber nur System-, Programm-
// und Sitzungsdateien. Was der Kernel nicht anbietet, wird übersprungen und gemeldet – der Host läuft weiter.
#ifdef __linux__
// Eigene Landlock-Definitionen (stabile Kernel-Schnittstelle): Ältere Kopfdateien kennen neuere Felder und Rechte
// nicht; was der Kernel kann, sagt er mit seiner ABI-Version
#ifndef SYS_landlock_create_ruleset
#define SYS_landlock_create_ruleset 444
#define SYS_landlock_add_rule 445
#define SYS_landlock_restrict_self 446
#endif
namespace ll {
constexpr uint64_t EXECUTE = 1ULL << 0, WRITE_FILE = 1ULL << 1, READ_FILE = 1ULL << 2, READ_DIR = 1ULL << 3,
                   REMOVE_DIR = 1ULL << 4, REMOVE_FILE = 1ULL << 5, MAKE_CHAR = 1ULL << 6, MAKE_DIR = 1ULL << 7,
                   MAKE_REG = 1ULL << 8, MAKE_SOCK = 1ULL << 9, MAKE_FIFO = 1ULL << 10, MAKE_BLOCK = 1ULL << 11,
                   MAKE_SYM = 1ULL << 12, REFER = 1ULL << 13, TRUNCATE = 1ULL << 14, IOCTL_DEV = 1ULL << 15,
                   RESOLVE_UNIX = 1ULL << 16;
constexpr uint64_t NET_BIND_TCP = 1ULL << 0, NET_CONNECT_TCP = 1ULL << 1;
constexpr uint64_t SCOPE_ABSTRACT_UNIX = 1ULL << 0, SCOPE_SIGNAL = 1ULL << 1;
constexpr uint32_t VERSION = 1U << 0, TSYNC = 1U << 3;
constexpr int RULE_PATH_BENEATH = 1;
// landlock_ruleset_attr: fs seit ABI 1, net seit ABI 4, scoped seit ABI 6 – der Kernel bekommt nur, was er kennt
struct Regelwerk {
  uint64_t fs, net, scoped;
};
struct __attribute__((packed)) Pfad { // landlock_path_beneath_attr
  uint64_t erlaubt;
  int32_t eltern;
};
// Für eine Datei (keinen Ordner) gelten nur diese Rechte; mehr lehnt der Kernel ab
constexpr uint64_t DATEI = EXECUTE | WRITE_FILE | READ_FILE | TRUNCATE | IOCTL_DEV;
constexpr uint64_t LESEN = EXECUTE | READ_FILE | READ_DIR;
// Alles, was Dateien anlegt, ändert oder löscht – dazu Geräte-ioctls (ABI 5) und das Verbinden mit fremden
// Unix-Sockets wie D-Bus (ABI 9)
uint64_t schreiben(int abi) {
  uint64_t r = WRITE_FILE | REMOVE_DIR | REMOVE_FILE | MAKE_CHAR | MAKE_DIR | MAKE_REG | MAKE_SOCK | MAKE_FIFO |
               MAKE_BLOCK | MAKE_SYM;
  if (abi >= 2) r |= REFER;
  if (abi >= 3) r |= TRUNCATE;
  if (abi >= 5) r |= IOCTL_DEV;
  if (abi >= 9) r |= RESOLVE_UNIX;
  return r;
}
} // namespace ll
// Rückgabe: ABI-Version von Landlock, 0 = nicht gesetzt (Gründe in fehler). Ohne Lese-Ordner bleibt das Lesen frei.
int landlockSetzen(const std::vector<std::string> &schreibOrdner, const std::vector<std::string> &leseOrdner,
                   std::vector<std::string> &fehler) {
  const long version = syscall(SYS_landlock_create_ruleset, nullptr, 0, ll::VERSION);
  if (version < 1) {
    fehler.push_back("Landlock bietet dieser Kernel nicht an");
    return 0;
  }
  const int abi = int(version);
  const uint64_t schreib = ll::schreiben(abi);
  const uint64_t lese = leseOrdner.empty() ? 0 : ll::LESEN;
  ll::Regelwerk attr{};
  attr.fs = schreib | lese;
  size_t groesse = sizeof(attr.fs);
  // Kein TCP (ABI 4), keine Signale an fremde Prozesse, kein Verbinden mit fremden abstrakten Sockets wie X11 (ABI 6)
  if (abi >= 4) {
    attr.net = ll::NET_BIND_TCP | ll::NET_CONNECT_TCP;
    groesse = offsetof(ll::Regelwerk, scoped);
  }
  if (abi >= 6) {
    attr.scoped = ll::SCOPE_ABSTRACT_UNIX | ll::SCOPE_SIGNAL;
    groesse = sizeof(attr);
  }
  const int regeln = int(syscall(SYS_landlock_create_ruleset, &attr, groesse, 0));
  if (regeln < 0) {
    fehler.push_back(std::string("Landlock-Regeln nicht angelegt: ") + std::strerror(errno));
    return 0;
  }
  auto erlauben = [&](const std::string &pfad, uint64_t rechte) {
    const int fd = open(pfad.c_str(), O_PATH | O_CLOEXEC);
    if (fd < 0) {
      fehler.push_back("Landlock: " + pfad + " nicht offen (" + std::strerror(errno) + ")");
      return;
    }
    struct stat st {};
    if (fstat(fd, &st) == 0 && !S_ISDIR(st.st_mode)) rechte &= ll::DATEI;
    ll::Pfad unter{rechte & attr.fs, fd};
    if (unter.erlaubt && syscall(SYS_landlock_add_rule, regeln, ll::RULE_PATH_BENEATH, &unter, 0))
      fehler.push_back("Landlock: Regel für " + pfad + " abgelehnt (" + std::strerror(errno) + ")");
    close(fd);
  };
  for (const auto &o : schreibOrdner) erlauben(o, schreib | lese);
  if (lese)
    for (const auto &o : leseOrdner) erlauben(o, lese);
  erlauben("/dev/null", ll::WRITE_FILE | ll::TRUNCATE | lese);
  // Landlock gilt je Thread: TSYNC setzt es für alle Threads des Prozesses zugleich. Ältere Kernel kennen das nicht –
  // dann gilt es für diesen Thread und alle, die er danach startet (die Rechen-Threads), nicht für ältere Geschwister
  bool ok = syscall(SYS_landlock_restrict_self, regeln, ll::TSYNC) == 0;
  if (!ok && errno == EINVAL) {
    ok = syscall(SYS_landlock_restrict_self, regeln, 0) == 0;
    if (ok) fehler.push_back("Landlock ohne TSYNC: gilt nicht für Threads, die schon vorher liefen");
  }
  if (!ok) fehler.push_back(std::string("Landlock nicht gesetzt: ") + std::strerror(errno));
  close(regeln);
  return ok ? abi : 0;
}
#if defined(__x86_64__)
// Neuere Aufrufe, die ältere Kopfdateien noch nicht kennen (Nummern für x86_64)
#ifndef __NR_pidfd_send_signal
#define __NR_pidfd_send_signal 424
#endif
#ifndef F_SETOWN_EX
#define F_SETOWN_EX 15
#endif
#ifndef FIOSETOWN
#define FIOSETOWN 0x8901
#endif
#ifndef SIOCSPGRP
#define SIOCSPGRP 0x8902
#endif
#ifndef __NR_io_uring_setup
#define __NR_io_uring_setup 425
#define __NR_io_uring_register 427
#endif
#ifndef __NR_open_tree
#define __NR_open_tree 428
#define __NR_move_mount 429
#define __NR_fsopen 430
#define __NR_fsconfig 431
#define __NR_fsmount 432
#define __NR_fspick 433
#endif
#ifndef __NR_pidfd_open
#define __NR_pidfd_open 434
#endif
#ifndef __NR_clone3
#define __NR_clone3 435
#endif
#ifndef __NR_pidfd_getfd
#define __NR_pidfd_getfd 438
#endif
#ifndef __NR_process_madvise
#define __NR_process_madvise 440
#endif
#ifndef __NR_mount_setattr
#define __NR_mount_setattr 442
#endif
#ifndef __NR_quotactl_fd
#define __NR_quotactl_fd 443
#endif
#ifndef __NR_fchmodat2
#define __NR_fchmodat2 452
#endif
#ifndef __NR_setxattrat
#define __NR_setxattrat 463
#endif
#ifndef __NR_removexattrat
#define __NR_removexattrat 466
#endif
#ifndef __NR_open_tree_attr
#define __NR_open_tree_attr 467
#endif
bool seccompSetzen(std::vector<std::string> &fehler) {
  constexpr uint32_t VERBOT = SECCOMP_RET_ERRNO | (EPERM & SECCOMP_RET_DATA);
  constexpr uint32_t FEHLT = SECCOMP_RET_ERRNO | (ENOSYS & SECCOMP_RET_DATA);
  constexpr uint32_t ERLAUBT = SECCOMP_RET_ALLOW;
  const uint32_t verboten[] = {
      // Neue Prozesse, fremde Prozesse (Signale an sich selbst: unten)
      __NR_execve, __NR_execveat, __NR_fork, __NR_vfork, __NR_ptrace, __NR_process_vm_readv, __NR_process_vm_writev,
      __NR_process_madvise, __NR_pidfd_open, __NR_pidfd_getfd, __NR_pidfd_send_signal, __NR_tkill,
      // Namensräume, Mounts, System
      __NR_mount, __NR_umount2, __NR_pivot_root, __NR_chroot, __NR_setns, __NR_unshare, __NR_open_tree,
      __NR_open_tree_attr, __NR_move_mount, __NR_fsopen, __NR_fsconfig, __NR_fsmount, __NR_fspick, __NR_mount_setattr,
      __NR_kexec_load, __NR_kexec_file_load, __NR_init_module, __NR_finit_module, __NR_delete_module, __NR_reboot,
      __NR_swapon, __NR_swapoff, __NR_acct, __NR_quotactl, __NR_quotactl_fd, __NR_bpf, __NR_perf_event_open,
      __NR_keyctl, __NR_add_key, __NR_request_key, __NR_userfaultfd, __NR_fanotify_init, __NR_open_by_handle_at,
      // io_uring: keine neuen Ringe, an den vorhandenen nichts umbauen
      __NR_io_uring_setup, __NR_io_uring_register,
      // Rechte, Besitzer, Zeitstempel und erweiterte Attribute von Dateien: Landlock regelt sie nicht
      __NR_chmod, __NR_fchmod, __NR_fchmodat, __NR_fchmodat2, __NR_chown, __NR_fchown, __NR_lchown, __NR_fchownat,
      __NR_setxattr, __NR_lsetxattr, __NR_fsetxattr, __NR_removexattr, __NR_lremovexattr, __NR_fremovexattr,
      __NR_setxattrat, __NR_removexattrat, __NR_utime, __NR_utimes, __NR_utimensat, __NR_futimesat, __NR_mknod,
      __NR_mknodat,
      // Kein Verbinden, auch nicht lokal: über D-Bus (systemd) oder X11 ließe sich sonst ein Prozess außerhalb starten.
      // Der Draht zum Hauptprozess besteht schon (geerbter Socket), er braucht kein connect.
      __NR_connect};
  const uint32_t ich = uint32_t(getpid());
  std::vector<sock_filter> p;
  const auto stmt = [&](uint16_t code, uint32_t k) { p.push_back(BPF_STMT(code, k)); };
  const auto jump = [&](uint16_t code, uint32_t k, uint8_t ja, uint8_t nein) { p.push_back(BPF_JUMP(code, k, ja, nein)); };
  // Das untere Wort eines Arguments (x86_64 ist little-endian); Zahlen wie pid und Schalter liegen ganz darin
  const auto arg = [](int i, bool oben = false) {
    return uint32_t(offsetof(seccomp_data, args) + i * sizeof(uint64_t) + (oben ? sizeof(uint32_t) : 0));
  };
  // Nur die 64-Bit-Aufrufe sind erlaubt: weder der 32-Bit-Weg (int 0x80) noch x32 führen am Filter vorbei
  stmt(BPF_LD | BPF_W | BPF_ABS, offsetof(seccomp_data, arch));
  jump(BPF_JMP | BPF_JEQ | BPF_K, AUDIT_ARCH_X86_64, 1, 0);
  stmt(BPF_RET | BPF_K, VERBOT);
  stmt(BPF_LD | BPF_W | BPF_ABS, offsetof(seccomp_data, nr));
  jump(BPF_JMP | BPF_JGE | BPF_K, 0x40000000u, 0, 1);
  stmt(BPF_RET | BPF_K, VERBOT);
  for (uint32_t nr : verboten) {
    jump(BPF_JMP | BPF_JEQ | BPF_K, nr, 0, 1);
    stmt(BPF_RET | BPF_K, VERBOT);
  }
  // Jeder Block unten endet mit einem RET; wird er übersprungen, steht die Aufrufnummer noch im Akkumulator.
  // clone3 nennt seine Schalter in einem Speicherblock, den der Filter nicht lesen kann: „gibt es nicht“ – die C-Bibliothek
  // nimmt dann clone, dessen Schalter er sieht
  jump(BPF_JMP | BPF_JEQ | BPF_K, __NR_clone3, 0, 1);
  stmt(BPF_RET | BPF_K, FEHLT);
  // clone nur für Threads (CLONE_THREAD), nie für einen neuen Prozess
  jump(BPF_JMP | BPF_JEQ | BPF_K, __NR_clone, 0, 4);
  stmt(BPF_LD | BPF_W | BPF_ABS, arg(0));
  jump(BPF_JMP | BPF_JSET | BPF_K, CLONE_THREAD, 0, 1);
  stmt(BPF_RET | BPF_K, ERLAUBT);
  stmt(BPF_RET | BPF_K, VERBOT);
  // Signale nur an den eigenen Prozess (abort, raise, Thread-Signale); kill(0) oder kill(-1) träfe die ganze Gruppe
  for (uint32_t nr : {uint32_t(__NR_kill), uint32_t(__NR_tgkill), uint32_t(__NR_rt_sigqueueinfo),
                      uint32_t(__NR_rt_tgsigqueueinfo)}) {
    jump(BPF_JMP | BPF_JEQ | BPF_K, nr, 0, 4);
    stmt(BPF_LD | BPF_W | BPF_ABS, arg(0));
    jump(BPF_JMP | BPF_JEQ | BPF_K, ich, 0, 1);
    stmt(BPF_RET | BPF_K, ERLAUBT);
    stmt(BPF_RET | BPF_K, VERBOT);
  }
  // Neue Sockets nur innerhalb des Rechners und nur als Strom (AF_UNIX, SOCK_STREAM oder SOCK_SEQPACKET): ein
  // Datagramm-Socket erreichte fremde Dienste auch ohne connect (sendto mit Adresse, etwa an /dev/log)
  jump(BPF_JMP | BPF_JEQ | BPF_K, __NR_socket, 0, 8);
  stmt(BPF_LD | BPF_W | BPF_ABS, arg(0));
  jump(BPF_JMP | BPF_JEQ | BPF_K, AF_UNIX, 0, 5);
  stmt(BPF_LD | BPF_W | BPF_ABS, arg(1));
  stmt(BPF_ALU | BPF_AND | BPF_K, 0xf);
  jump(BPF_JMP | BPF_JEQ | BPF_K, SOCK_STREAM, 1, 0);
  jump(BPF_JMP | BPF_JEQ | BPF_K, SOCK_SEQPACKET, 0, 1);
  stmt(BPF_RET | BPF_K, ERLAUBT);
  stmt(BPF_RET | BPF_K, VERBOT);
  // Paare ebenso: Auch ein Datagramm-Paar könnte mit sendmsg an eine fremde Adresse schicken
  jump(BPF_JMP | BPF_JEQ | BPF_K, __NR_socketpair, 0, 8);
  stmt(BPF_LD | BPF_W | BPF_ABS, arg(0));
  jump(BPF_JMP | BPF_JEQ | BPF_K, AF_UNIX, 0, 5);
  stmt(BPF_LD | BPF_W | BPF_ABS, arg(1));
  stmt(BPF_ALU | BPF_AND | BPF_K, 0xf);
  jump(BPF_JMP | BPF_JEQ | BPF_K, SOCK_STREAM, 1, 0);
  jump(BPF_JMP | BPF_JEQ | BPF_K, SOCK_SEQPACKET, 0, 1);
  stmt(BPF_RET | BPF_K, ERLAUBT);
  stmt(BPF_RET | BPF_K, VERBOT);
  // Signale auf Umwegen: Ein Datei-Besitzer (F_SETOWN, mit O_ASYNC) bekäme SIGIO. Nur der eigene Prozess darf es sein;
  // F_SETOWN_EX nennt ihn in einem Speicherblock, den der Filter nicht lesen kann
  jump(BPF_JMP | BPF_JEQ | BPF_K, __NR_fcntl, 0, 7);
  stmt(BPF_LD | BPF_W | BPF_ABS, arg(1));
  jump(BPF_JMP | BPF_JEQ | BPF_K, F_SETOWN_EX, 4, 0);
  jump(BPF_JMP | BPF_JEQ | BPF_K, F_SETOWN, 0, 2);
  stmt(BPF_LD | BPF_W | BPF_ABS, arg(2));
  jump(BPF_JMP | BPF_JEQ | BPF_K, ich, 0, 1);
  stmt(BPF_RET | BPF_K, ERLAUBT);
  stmt(BPF_RET | BPF_K, VERBOT);
  // … und dasselbe als ioctl an einem Socket (der Prozess steht dort hinter einem Zeiger)
  jump(BPF_JMP | BPF_JEQ | BPF_K, __NR_ioctl, 0, 5);
  stmt(BPF_LD | BPF_W | BPF_ABS, arg(1));
  jump(BPF_JMP | BPF_JEQ | BPF_K, FIOSETOWN, 1, 0);
  jump(BPF_JMP | BPF_JEQ | BPF_K, SIOCSPGRP, 0, 1);
  stmt(BPF_RET | BPF_K, VERBOT);
  stmt(BPF_RET | BPF_K, ERLAUBT);
  // sendto nur ohne Zieladresse (wie send): Ein Strom-Socket schickt ohnehin nur an seine Gegenstelle
  jump(BPF_JMP | BPF_JEQ | BPF_K, __NR_sendto, 0, 6);
  stmt(BPF_LD | BPF_W | BPF_ABS, arg(4));
  jump(BPF_JMP | BPF_JEQ | BPF_K, 0, 0, 3);
  stmt(BPF_LD | BPF_W | BPF_ABS, arg(4, true));
  jump(BPF_JMP | BPF_JEQ | BPF_K, 0, 0, 1);
  stmt(BPF_RET | BPF_K, ERLAUBT);
  stmt(BPF_RET | BPF_K, VERBOT);
  stmt(BPF_RET | BPF_K, ERLAUBT);
  sock_fprog prog{static_cast<unsigned short>(p.size()), p.data()};
  const long r = syscall(SYS_seccomp, SECCOMP_SET_MODE_FILTER, SECCOMP_FILTER_FLAG_TSYNC, &prog);
  if (r != 0) {
    fehler.push_back(r > 0 ? "seccomp: ein Thread ließ sich nicht angleichen"
                           : std::string("seccomp nicht gesetzt: ") + std::strerror(errno));
    return false;
  }
  return true;
}
#else
bool seccompSetzen(std::vector<std::string> &fehler) {
  fehler.push_back("Der Systemaufruf-Filter gibt es nur für x86_64");
  return false;
}
#endif
#endif

std::vector<std::string> texte(const Napi::Value &v) {
  std::vector<std::string> aus;
  if (!v.IsArray()) return aus;
  auto a = v.As<Napi::Array>();
  for (uint32_t i = 0; i < a.Length(); i++)
    if (a.Get(i).IsString()) aus.push_back(a.Get(i).As<Napi::String>().Utf8Value());
  return aus;
}

// abschotten(schreibOrdner: string[], leseOrdner?: string[]) → { noNewPrivs, seccomp, landlock (ABI oder 0),
// lesen (ob das Lesen beschränkt ist), speicherauszug (ob ein Absturz noch ein Abbild schreibt), fehler: string[] }.
// Ohne Lese-Ordner bleibt das Lesen frei.
Napi::Value Abschotten(const Napi::CallbackInfo &info) {
  auto env = info.Env();
  auto aus = Napi::Object::New(env);
  const auto schreibOrdner = info.Length() >= 1 ? texte(info[0]) : std::vector<std::string>{};
  const auto leseOrdner = info.Length() >= 2 ? texte(info[1]) : std::vector<std::string>{};
  std::vector<std::string> fehler;
#ifdef __linux__
  const bool nnp = prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) == 0;
  if (!nnp) fehler.push_back(std::string("no_new_privs nicht gesetzt: ") + std::strerror(errno));
  // Kein Speicherauszug: Jeder Absturz an einer fremden Datei legte sonst ein Abbild des Hosts samt Modell auf die
  // Platte (auch systemd-coredump hält sich an die Grenze); nachstellen lässt er sich mit dem Absturz-Bericht
  const rlimit keins{0, 0};
  const bool ohneAuszug = setrlimit(RLIMIT_CORE, &keins) == 0;
  if (!ohneAuszug) fehler.push_back(std::string("Speicherauszug nicht abgeschaltet: ") + std::strerror(errno));
  // Landlock zuerst: es braucht open(), das der Filter danach nicht verbietet, aber so ist die Reihenfolge eindeutig
  const int landlock = nnp ? landlockSetzen(schreibOrdner, leseOrdner, fehler) : 0;
  const bool sec = nnp && seccompSetzen(fehler);
  aus.Set("noNewPrivs", nnp);
  aus.Set("seccomp", sec);
  aus.Set("landlock", landlock);
  aus.Set("lesen", landlock > 0 && !leseOrdner.empty());
  aus.Set("speicherauszug", !ohneAuszug);
#else
  fehler.push_back("Abschottung gibt es nur unter Linux");
  aus.Set("noNewPrivs", false);
  aus.Set("seccomp", false);
  aus.Set("landlock", 0);
  aus.Set("lesen", false);
#endif
  auto f = Napi::Array::New(env, fehler.size());
  for (size_t i = 0; i < fehler.size(); i++) f.Set(uint32_t(i), fehler[i]);
  aus.Set("fehler", f);
  return aus;
}

// abschottungPruefen(probeDatei: string, leseProbe?: string) → je „gesperrt“ oder „offen“: prozess, netz, verbinden,
// datagramm, signal, prozessinfo, rechte, schreiben, lesen – mit Aufrufen, die nichts anrichten, auch wenn sie erlaubt
// sind (execve und chmod auf Pfade, die es nicht gibt; Sockets, die gleich wieder zu sind; Signal 0 an den
// Elternprozess prüft nur; eine Probedatei, die gleich wieder weg ist; Dateien, die nur gelesen würden)
Napi::Value AbschottungPruefen(const Napi::CallbackInfo &info) {
  auto env = info.Env();
  auto aus = Napi::Object::New(env);
#ifdef __linux__
  const auto zustand = [](bool gesperrt) { return gesperrt ? "gesperrt" : "offen"; };
  const char *nirgends = "/formwerk-abschottung-probe-gibt-es-nicht";
  const char *argv[] = {nirgends, nullptr};
  const char *envp[] = {nullptr};
  errno = 0;
  syscall(SYS_execve, argv[0], argv, envp);
  aus.Set("prozess", zustand(errno == EPERM));
  const int s = socket(AF_INET, SOCK_STREAM | SOCK_CLOEXEC, 0);
  aus.Set("netz", zustand(s < 0 && errno == EPERM));
  if (s >= 0) close(s);
  // Verbinden mit einem lokalen Socket, den es nicht gibt: gesperrt heißt EPERM (Filter) oder EACCES (Landlock)
  // statt ENOENT
  const int u = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
  if (u >= 0) {
    sockaddr_un ziel{};
    ziel.sun_family = AF_UNIX;
    std::strncpy(ziel.sun_path, "/formwerk-abschottung-probe-gibt-es-nicht.sock", sizeof(ziel.sun_path) - 1);
    errno = 0;
    const int c = connect(u, reinterpret_cast<sockaddr *>(&ziel), sizeof(ziel));
    aus.Set("verbinden", zustand(c < 0 && (errno == EPERM || errno == EACCES)));
    close(u);
  }
  const int d = socket(AF_UNIX, SOCK_DGRAM | SOCK_CLOEXEC, 0);
  const bool dGesperrt = d < 0 && errno == EPERM;
  if (d >= 0) close(d);
  int paar[2] = {-1, -1};
  const bool pGesperrt = socketpair(AF_UNIX, SOCK_DGRAM | SOCK_CLOEXEC, 0, paar) < 0 && errno == EPERM;
  for (int fd : paar)
    if (fd >= 0) close(fd);
  aus.Set("datagramm", zustand(dGesperrt && pGesperrt));
  // Signal 0 prüft nur; F_SETOWN an einem Strom-Paar ohne O_ASYNC löst nie ein Signal aus
  const pid_t eltern = getppid();
  if (eltern > 1) {
    const bool kGesperrt = kill(eltern, 0) < 0 && errno == EPERM;
    bool oGesperrt = false;
    if (socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, paar) == 0) {
      oGesperrt = fcntl(paar[0], F_SETOWN, eltern) < 0 && errno == EPERM;
      close(paar[0]);
      close(paar[1]);
    }
    aus.Set("signal", zustand(kGesperrt && oGesperrt));
    // Was andere Prozesse in ihrer Befehlszeile tragen, geht den Host nichts an (/proc nur für sich selbst)
    const std::string fremd = "/proc/" + std::to_string(eltern) + "/cmdline";
    const int f = open(fremd.c_str(), O_RDONLY | O_CLOEXEC);
    aus.Set("prozessinfo", zustand(f < 0 && errno == EACCES));
    if (f >= 0) close(f);
  }
  errno = 0;
  const int m = chmod(nirgends, 0600);
  aus.Set("rechte", zustand(m < 0 && errno == EPERM));
  if (info.Length() >= 1 && info[0].IsString()) {
    const std::string pfad = info[0].As<Napi::String>().Utf8Value();
    const int fd = open(pfad.c_str(), O_CREAT | O_EXCL | O_WRONLY | O_CLOEXEC, 0600);
    aus.Set("schreiben", zustand(fd < 0 && errno == EACCES));
    if (fd >= 0) {
      close(fd);
      unlink(pfad.c_str());
    }
  }
  if (info.Length() >= 2 && info[1].IsString()) {
    const std::string pfad = info[1].As<Napi::String>().Utf8Value();
    const int fd = open(pfad.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC);
    aus.Set("lesen", zustand(fd < 0 && errno == EACCES));
    if (fd >= 0) close(fd);
  }
#endif
  return aus;
}
fw::Json fromJS(const Napi::Value &v, unsigned depth = 0) {
  if (depth > 64)
    throw fw::Error("ungueltige_eingabe",
                    "Anfragedaten sind zyklisch oder zu tief verschachtelt.");
  if (v.IsNull())
    return nullptr;
  if (v.IsBoolean())
    return v.As<Napi::Boolean>().Value();
  if (v.IsNumber()) {
    double n = v.As<Napi::Number>().DoubleValue();
    if (!std::isfinite(n))
      throw fw::Error("ungueltige_eingabe", "Zahlen müssen endlich sein.");
    return n;
  }
  if (v.IsString())
    return v.As<Napi::String>().Utf8Value();
  if (v.IsTypedArray()) {
    auto a = v.As<Napi::TypedArray>();
    if (a.TypedArrayType() != napi_uint8_array)
      throw fw::Error("ungueltige_eingabe",
                      "Binärdaten müssen Uint8Array sein.");
    auto b = v.As<Napi::Uint8Array>();
    return fw::Json::binary(
        std::vector<uint8_t>(b.Data(), b.Data() + b.ElementLength()));
  }
  if (v.IsArray()) {
    fw::Json a = fw::Json::array();
    auto js = v.As<Napi::Array>();
    for (uint32_t i = 0; i < js.Length(); i++)
      a.push_back(fromJS(js.Get(i), depth + 1));
    return a;
  }
  if (v.IsObject()) {
    fw::Json out = fw::Json::object();
    auto obj = v.As<Napi::Object>();
    auto keys = obj.GetPropertyNames();
    for (uint32_t i = 0; i < keys.Length(); i++) {
      auto k = keys.Get(i).As<Napi::String>().Utf8Value();
      if (!obj.Get(k).IsUndefined())
        out[k] = fromJS(obj.Get(k), depth + 1);
    }
    return out;
  }
  throw fw::Error("ungueltige_eingabe",
                  "Nicht unterstützter Datentyp in der Anfrage.");
}
Napi::Value toJS(Napi::Env env, const fw::Json &j,
                 const std::string &key = "") {
  if (j.is_binary()) {
    const auto &b = j.get_binary();
    auto a = Napi::Uint8Array::New(env, b.size());
    if (!b.empty())
      std::memcpy(a.Data(), b.data(), b.size());
    return a;
  }
  if (j.is_array()) {
    if (key == "positionen" || key == "normalen" || key == "punkte") {
      auto a = Napi::Float32Array::New(env, j.size());
      for (size_t i = 0; i < j.size(); i++)
        a[i] = j[i].get<float>();
      return a;
    }
    if (key == "indizes") {
      auto a = Napi::Uint32Array::New(env, j.size());
      for (size_t i = 0; i < j.size(); i++)
        a[i] = j[i].get<uint32_t>();
      return a;
    }
    auto a = Napi::Array::New(env, j.size());
    for (size_t i = 0; i < j.size(); i++)
      a.Set(uint32_t(i), toJS(env, j[i]));
    return a;
  }
  if (j.is_object()) {
    auto o = Napi::Object::New(env);
    for (auto i = j.begin(); i != j.end(); ++i)
      o.Set(i.key(), toJS(env, i.value(), i.key()));
    return o;
  }
  if (j.is_string())
    return Napi::String::New(env, j.get<std::string>());
  if (j.is_boolean())
    return Napi::Boolean::New(env, j.get<bool>());
  if (j.is_number())
    return Napi::Number::New(env, j.get<double>());
  return env.Null();
}
// Shared with Atomics in the adapter. Never call N-API from OCCT threads.
class WorkerProgress : public Message_ProgressIndicator {
  int32_t *control;
public:
  explicit WorkerProgress(int32_t *p) : control(p) {}
  Standard_Boolean UserBreak() override {
    return __atomic_load_n(control, __ATOMIC_SEQ_CST) != 0;
  }
  void Show(const Message_ProgressScope &, Standard_Boolean) override {
    __atomic_store_n(control + 1, int32_t(GetPosition() * 1000000), __ATOMIC_SEQ_CST);
  }
};
class RequestWorker : public Napi::AsyncWorker {
  fw::Kernel &kernel;
  std::string art, code;
  fw::Json data, result, details;
  fw::Id first = 0, last = 0;
  Napi::Promise::Deferred deferred;
  Napi::ObjectReference owner;
  Napi::Reference<Napi::Int32Array> controlRef;
  Handle(Message_ProgressIndicator) indicator;
public:
  RequestWorker(Napi::Env env, fw::Kernel &k, Napi::Object object,
                std::string a, fw::Json d, Napi::Int32Array control)
      : Napi::AsyncWorker(env), kernel(k), art(std::move(a)), data(std::move(d)),
        deferred(Napi::Promise::Deferred::New(env)), owner(Napi::Persistent(object)),
        controlRef(Napi::Persistent(control)), indicator(new WorkerProgress(control.Data())) {}
  Napi::Promise promise() const { return deferred.Promise(); }
  void Execute() override {
    first = kernel.checkpoint();
    try {
      result = kernel.request(art, data, indicator);
      last = kernel.checkpoint();
    } catch (const fw::Error &e) {
      code = e.code;
      details = e.details;
      SetError(e.what());
    } catch (const std::exception &e) {
      code = "kern_abgestuerzt";
      SetError(e.what());
    }
  }
  void OnOK() override {
    deferred.Resolve(toJS(Env(), {{"ergebnis", std::move(result)},
                                  {"neu", {first, last}}}));
  }
  void OnError(const Napi::Error &e) override {
    e.Set("code", code);
    if (details.is_object())
      e.Set("details", toJS(Env(), details));
    deferred.Reject(e.Value());
  }
  // Endet die Umgebung (process.exit, worker.terminate, App-Ende), während Execute noch rechnet, wartet Node im
  // Aufräumen auf diese Arbeit und ruft den Abschluss erst dort – JS darf dann nicht mehr laufen. Resolve/Reject
  // scheitern, node-addon-api wirft Napi::Error, und ohne Fänger endete der Prozess mit std::terminate (SIGABRT, Exit
  // 134; npm meldet 1) – je nach Zeitpunkt, also nur gelegentlich. Mit NODE_API_SWALLOW_UNTHROWABLE_EXCEPTIONS (CMake)
  // verschluckt node-addon-api das selbst; der Fänger hier ist die zweite Sicherung: nichts melden, nur freigeben.
  void OnWorkComplete(Napi::Env env, napi_status status) override {
    try {
      Napi::AsyncWorker::OnWorkComplete(env, status);
    } catch (const Napi::Error &) {
      Destroy(); // die Basis kam vor ihrem Destroy() nicht mehr an
    }
  }
};
class NativeKernel : public Napi::ObjectWrap<NativeKernel> {
  fw::Kernel kernel;

public:
  NativeKernel(const Napi::CallbackInfo &i) : ObjectWrap(i) {}
  Napi::Value requestAsync(const Napi::CallbackInfo &i) {
    try {
      if (i.Length() != 3 || !i[0].IsString() || !i[2].IsTypedArray() ||
          i[2].As<Napi::TypedArray>().TypedArrayType() != napi_int32_array ||
          i[2].As<Napi::Int32Array>().ElementLength() != 2)
        throw fw::Error("ungueltige_eingabe", "Ungültige Worker-Anfrage.");
      auto *task = new RequestWorker(i.Env(), kernel, i.This().As<Napi::Object>(),
          i[0].As<Napi::String>().Utf8Value(), fromJS(i[1]), i[2].As<Napi::Int32Array>());
      auto promise = task->promise();
      task->Queue();
      return promise;
    } catch (const fw::Error &e) {
      auto error = Napi::Error::New(i.Env(), e.what());
      error.Set("code", e.code);
      error.ThrowAsJavaScriptException();
      return i.Env().Undefined();
    }
  }
  // Nur zwischen Anfragen aufrufen; der Host serialisiert alle Zugriffe auf Kernel.
  Napi::Value tagCounter(const Napi::CallbackInfo &i) {
    if (i.Length()) {
      double n = i[0].IsNumber() ? i[0].As<Napi::Number>().DoubleValue() : 0;
      if (!std::isfinite(n) || n < 1 || n > UINT32_MAX || std::floor(n) != n) {
        auto e = Napi::Error::New(i.Env(), "Ungültiger Tag-Zähler.");
        e.Set("code", "ungueltige_eingabe");
        e.ThrowAsJavaScriptException();
        return i.Env().Undefined();
      }
      kernel.reserveTags(static_cast<fw::Id>(n));
    }
    return Napi::Number::New(i.Env(), kernel.tagCheckpoint());
  }
  Napi::Value discard(const Napi::CallbackInfo &i) {
    kernel.discard(i[0].As<Napi::Number>().Uint32Value(),
                   i[1].As<Napi::Number>().Uint32Value());
    return i.Env().Undefined();
  }
  Napi::Value request(const Napi::CallbackInfo &i) {
    try {
      if (i.Length() != 2 || !i[0].IsString())
        throw fw::Error("ungueltige_eingabe",
                        "Erwartet werden Anfrageart und Daten.");
      return toJS(i.Env(), kernel.request(i[0].As<Napi::String>().Utf8Value(),
                                          fromJS(i[1])));
    } catch (const fw::Error &e) {
      auto err = Napi::Error::New(i.Env(), e.what());
      err.Set("code", e.code);
      err.Set("text", e.what());
      if (e.details.is_object())
        err.Set("details", toJS(i.Env(), e.details));
      err.ThrowAsJavaScriptException();
    } catch (const std::exception &e) {
      auto err = Napi::Error::New(i.Env(), e.what());
      err.Set("code", "kern_abgestuerzt");
      err.ThrowAsJavaScriptException();
    }
    return i.Env().Undefined();
  }
  static void init(Napi::Env e, Napi::Object exports) {
    exports.Set(
        "Kernel",
        DefineClass(e, "Kernel",
                    {InstanceMethod("anfrage", &NativeKernel::request),
                     InstanceMethod("anfrageAsync", &NativeKernel::requestAsync),
                     InstanceMethod("tagZaehler", &NativeKernel::tagCounter),
                     InstanceMethod("verwerfen", &NativeKernel::discard)}));
  }
};
} // namespace
void InitFwkern(Napi::Env e, Napi::Object exports) {
  static std::once_flag quiet;
  std::call_once(quiet, [] {
    Message::DefaultMessenger()->ChangePrinters().Clear();
  });
  NativeKernel::init(e, exports);
  exports.Set("abschotten", Napi::Function::New(e, Abschotten));
  exports.Set("abschottungPruefen", Napi::Function::New(e, AbschottungPruefen));
}
