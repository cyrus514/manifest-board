// The second look at what was said: a small program of its own, so that a mistake in the big library can never take the board down with it.
// app/Second.swift starts it, hands it the sound of one sentence at a time and gets the words back. It opens nothing but the two files it
// is given, keeps no sound, and ends when the app does, because then nobody holds the other end of its input any more.
//
// In: three numbers of 32 bits (which question, bytes of words, samples of sound), the words, then the sound: 16000 samples a second, one channel.
// Out: a line "ready" once, then for each question its number, a tab and what was heard.
#include <dlfcn.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

// What is used of whisper.h, exactly as release b5907 of whisper.cpp has it (MIT licence, github.com/ggml-org/whisper.cpp). Another release
// can have another order, so these change together with the address and the checksum in server/ear.mjs.
struct whisper_context_params {
    bool use_gpu;
    bool flash_attn;
    int gpu_device;
    bool dtw_token_timestamps;
    int dtw_aheads_preset;
    int dtw_n_top;
    struct { size_t n; const void * heads; } dtw_aheads;
    size_t dtw_mem_size;
};
struct whisper_full_params {
    int strategy;
    int n_threads;
    int n_max_text_ctx;
    int offset_ms;
    int duration_ms;
    bool translate;
    bool no_context;
    bool no_timestamps;
    bool single_segment;
    bool print_special;
    bool print_progress;
    bool print_realtime;
    bool print_timestamps;
    bool token_timestamps;
    float thold_pt;
    float thold_ptsum;
    int max_len;
    bool split_on_word;
    int max_tokens;
    bool debug_mode;
    int audio_ctx;
    bool tdrz_enable;
    const char * suppress_regex;
    const char * initial_prompt;
    bool carry_initial_prompt;
    const int32_t * prompt_tokens;
    int prompt_n_tokens;
    const char * language;
    bool detect_language;
    bool suppress_blank;
    bool suppress_nst;
    float temperature;
    float max_initial_ts;
    float length_penalty;
    float temperature_inc;
    float entropy_thold;
    float logprob_thold;
    float no_speech_thold;
    struct {
        int best_of;
    } greedy;
    struct {
        int beam_size;
        float patience;
    } beam_search;
    void * new_segment_callback;
    void * new_segment_callback_user_data;
    void * progress_callback;
    void * progress_callback_user_data;
    void * encoder_begin_callback;
    void * encoder_begin_callback_user_data;
    void * abort_callback;
    void * abort_callback_user_data;
    void * logits_filter_callback;
    void * logits_filter_callback_user_data;
    void * grammar_rules;
    size_t n_grammar_rules;
    size_t i_start_rule;
    float grammar_penalty;
    bool vad;
    const char * vad_model_path;
    struct { float a; int b, c; float d; int e; float f; } vad_params;
};

static bool take(void *to, size_t size) { return size == 0 || fread(to, size, 1, stdin) == 1; }

int main(int count, char **given) {
    if (count != 3) return 2;
    void *library = dlopen(given[1], RTLD_NOW | RTLD_LOCAL);
    if (!library) { fprintf(stderr, "%s\n", dlerror()); return 3; }
    struct whisper_context_params (*plain_context)(void) = dlsym(library, "whisper_context_default_params");
    struct whisper_full_params (*plain)(int) = dlsym(library, "whisper_full_default_params");
    void *(*open_model)(const char *, struct whisper_context_params) = dlsym(library, "whisper_init_from_file_with_params");
    int (*listen)(void *, struct whisper_full_params, const float *, int) = dlsym(library, "whisper_full");
    int (*pieces)(void *) = dlsym(library, "whisper_full_n_segments");
    const char *(*piece)(void *, int) = dlsym(library, "whisper_full_get_segment_text");
    if (!plain_context || !plain || !open_model || !listen || !pieces || !piece) return 3;
    struct whisper_context_params how = plain_context();
    how.use_gpu = true;
    how.flash_attn = true;
    void *model = open_model(given[2], how);
    if (!model) return 4;

    bool warm = false;
    for (;;) {
        // The first time is slow, because the graphics chip gets its programs then. So it listens to a second of nothing before it says that it is ready.
        uint32_t head[3] = { 0, 0, 16000 };
        if (warm && !take(head, sizeof head)) break;
        if (head[1] > 65536 || head[2] > 16000 * 120) break;
        char *words = calloc(head[1] + 1, 1);
        float *sound = calloc(head[2] + 1, sizeof(float));
        if (!words || !sound || (warm && (!take(words, head[1]) || !take(sound, head[2] * sizeof(float))))) break;
        struct whisper_full_params p = plain(0);
        p.n_threads = 4;
        p.no_context = p.no_timestamps = p.single_segment = p.suppress_nst = true;
        p.print_progress = p.print_realtime = p.print_timestamps = false;
        p.temperature_inc = 0; // one try: a second one would come too late
        p.language = "en";
        p.initial_prompt = words;
        int failed = listen(model, p, sound, (int)head[2]);
        if (!warm) { warm = true; puts("ready"); } else {
            printf("%u\t", head[0]);
            for (int i = 0; !failed && i < pieces(model); i++) for (const char *c = piece(model, i); *c; c++) putchar(*c == '\n' || *c == '\r' ? ' ' : *c);
            putchar('\n');
        }
        free(words);
        free(sound);
        if (fflush(stdout)) break;
    }
    _exit(0); // without tidying up: the library can stumble over that, and macOS takes everything back anyway
}
