# The README's demo GIF (docs/demo.gif). Re-record it with `pnpm demo:record`; see README.md.
# `agent` is demo/agent.mjs: a scripted stand-in for Claude that talks to dealgate over MCP.

Output "/out/demo.gif"

Require dealgate
Require agent

Set Shell bash
Set FontSize 15
Set Width 1280
Set Height 600
Set Padding 24
Set Theme "Catppuccin Mocha"
Set TypingSpeed 35ms

Hide
Type "mkdir -p ~/acme && cd ~/acme && clear"
Enter
Show

# Set up a project with a made-up CRM.
Type "dealgate init --demo"
Enter
Wait
Sleep 2.5s

Type "# An agent asks for two changes. One is applied, one waits for a person."
Enter
Type 'agent contacts/102 "phone=+1 303 555 0142" deals/302 amount=18500'
Enter
Wait
Sleep 5s

Type "# The rules say only people can close deals."
Enter
Type "agent deals/303 dealstage=closedwon"
Enter
Wait
Sleep 5s

Hide
Type "clear"
Enter
Show

# A person reviews what's waiting.
Type "dealgate pending"
Enter
Wait
Sleep 2s
Type "dealgate show 2"
Enter
Wait
Sleep 5s

Hide
Type "clear"
Enter
Show

# Approve it, change your mind, undo it, and see the record of it all.
Type "dealgate approve 2"
Enter
Wait
Sleep 2s
Type "dealgate undo 2"
Enter
Wait
Sleep 2.5s
Type "dealgate log"
Enter
Wait
Sleep 7s
