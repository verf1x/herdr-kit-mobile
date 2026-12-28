import java.util.LinkedHashSet;
import org.json.JSONArray;
import org.json.JSONObject;

class Local {
    static String run(String text) throws Exception {
        JSONArray input = new JSONArray(text), out = new JSONArray();
        LinkedHashSet<String> queue = new LinkedHashSet<>();
        String pending = null;
        long after = 0;
        int version = 0;
        boolean restored = false, unknown = false, ready = false;
        for (int i = 0; i < input.length(); i++) {
            JSONObject m = input.getJSONObject(i);
            String command = m.optString("command");
            if (m.optInt("id", -1) == 0) {
                version = m.optInt("protocol", 1);
                ready = false;
                if (version != 2 && pending != null) unknown = true;
                out.put(version == 2 ? "sync "+after : version == 1 ? "legacy" : "unsupported");
            } else if (m.optBoolean("restart")) {
                after = 0;
                ready = false;
                queue.clear();
                restored = pending != null;
            } else if (m.optString("op").equals("chat.send")) {
                if (version == 1 && pending == null) out.put("send legacy");
                if (version == 2 && !command.equals(pending)) queue.add(command);
            } else if (m.optBoolean("flush") && ready && pending == null && !queue.isEmpty()) {
                pending = queue.iterator().next();
                queue.remove(pending);
                out.put("send "+pending);
            } else if (m.has("position") && version == 2) {
                long position = m.getLong("position");
                JSONArray events = m.getJSONArray("events");
                boolean replay = m.isNull("snapshot");
                boolean valid = position >= 0 && position <= 9007199254740991L
                    && position == m.getDouble("position");
                if (replay) {
                    valid &= position == after + events.length();
                    for (int j = 0; j < events.length(); j++)
                        valid &= events.getJSONObject(j).getDouble("seq") == after+j+1;
                }
                ready = valid;
                if (!valid) {
                    out.put("close");
                    continue;
                }
                if (replay)
                    while (after < position) out.put("apply "+(++after));
                after = position;
                out.put("ack "+after);
                if (pending != null) out.put("query "+pending);
            } else if (ready && m.optLong("seq") > after) {
                if (m.getLong("seq") != after+1) {
                    ready = false;
                    out.put("close");
                } else {
                    out.put("apply "+(++after));
                    out.put("ack "+after);
                }
            } else if (ready && m.has("result") && command.equals(pending)) {
                String status = m.getString("result");
                if (status.equals("accepted") || status.equals("error") ||
                    (status.equals("missing") && !unknown && restored)) {
                    out.put(status.equals("accepted") ? status : "error");
                    pending = null;
                    unknown = restored = false;
                } else if (status.equals("missing") && !unknown) {
                    out.put("send "+pending);
                } else {
                    unknown = true;
                    out.put("hold");
                }
            }
        }
        return out.toString();
    }
}
