package game;

import java.io.BufferedInputStream;
import java.io.InputStream;
import javax.sound.midi.MidiChannel;
import javax.sound.midi.MidiSystem;
import javax.sound.midi.Sequence;
import javax.sound.midi.Sequencer;
import javax.sound.midi.Soundbank;
import javax.sound.midi.Synthesizer;

/**
 * Lightweight MIDI music + SoundFont SFX playback for GoldenAxe3D,
 * with clean shutdown so JVM exits immediately when the window closes.
 */
public class SoundEngine {

    private Sequencer sequencer;
    private Synthesizer musicSynth;
    private Synthesizer sfxSynth;
    private boolean ready = false;

    public void init() {
        try {
            musicSynth = MidiSystem.getSynthesizer();
            musicSynth.open();
            sequencer = MidiSystem.getSequencer(false);
            sequencer.open();
            sequencer.getTransmitter().setReceiver(musicSynth.getReceiver());
            for (MidiChannel ch : musicSynth.getChannels()) {
                ch.controlChange(7, 36);
            }

            sfxSynth = MidiSystem.getSynthesizer();
            sfxSynth.open();
            try (InputStream is = SoundEngine.class.getResourceAsStream("/sound_effects.sf2")) {
                if (is != null) {
                    Soundbank sb = MidiSystem.getSoundbank(new BufferedInputStream(is));
                    sfxSynth.loadAllInstruments(sb);
                }
            }
            for (MidiChannel ch : sfxSynth.getChannels()) {
                ch.controlChange(7, 100);
            }
            ready = true;
        } catch (Exception ex) {
            System.err.println("Audio init warning: " + ex.getMessage());
            ready = false;
        }
    }

    public void playMusic(String resourcePath) {
        if (!ready || sequencer == null) return;
        try (InputStream is = SoundEngine.class.getResourceAsStream(resourcePath)) {
            if (is == null) return;
            Sequence seq = MidiSystem.getSequence(new BufferedInputStream(is));
            sequencer.stop();
            sequencer.setSequence(seq);
            sequencer.setLoopCount(Sequencer.LOOP_CONTINUOUSLY);
            sequencer.start();
        } catch (Exception ex) {
            // Non-fatal
        }
    }

    public void playSfxNote(int note, int velocity) {
        if (!ready || sfxSynth == null) return;
        try {
            MidiChannel ch = sfxSynth.getChannels()[0];
            ch.noteOff(note);
            ch.noteOn(note, velocity);
        } catch (Exception ignored) {
        }
    }

    public void shutdown() {
        try {
            if (sequencer != null && sequencer.isOpen()) {
                sequencer.stop();
                sequencer.close();
            }
            if (musicSynth != null && musicSynth.isOpen()) musicSynth.close();
            if (sfxSynth != null && sfxSynth.isOpen()) sfxSynth.close();
        } catch (Exception ignored) {
        }
    }
}
