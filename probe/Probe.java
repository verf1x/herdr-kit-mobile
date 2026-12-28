import java.io.BufferedReader;
import java.io.FileReader;
import org.json.JSONArray;

public class Probe {
    static native String run(String input);

    public static void main(String[] args) throws Exception {
        boolean shared = args[0].equals("jni");
        try (BufferedReader reader = new BufferedReader(new FileReader(args[1]))) {
            String input = reader.readLine();
            long start = System.nanoTime();
            if (shared) System.load(args[2]);
            do {
                String result = shared ? run(input) : Local.run(input);
                JSONArray parsed = new JSONArray(result);
                if (start != 0) {
                    System.out.println((System.nanoTime() - start) / 1e6);
                    start = 0;
                }
                System.out.println(parsed);
            } while ((input = reader.readLine()) != null);
        }
    }
}
